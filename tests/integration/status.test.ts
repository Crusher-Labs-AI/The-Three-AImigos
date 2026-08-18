import { rm } from "node:fs/promises";

import { describe, expect, it, vi } from "vitest";
import { CommanderError } from "commander";
import { runDoctor } from "../../src/application/doctor.js";
import { runPrerequisites } from "../../src/application/prerequisites.js";
import { runStatus } from "../../src/application/status.js";
import { refreshModels, validateModelsRefreshResult } from "../../src/application/models.js";
import { createDefaultCliServices, runCli, withIsolatedProbeContext } from "../../src/cli.js";
import { officialModels } from "../../src/catalog/official-models.js";
import type { ProviderAdapter, ProviderAuthentication, ProviderStatus, ValidationOptions } from "../../src/providers/types.js";

const report = await runDoctor({
  loadConfig: () => Promise.resolve({ schemaVersion: 1, profile: "standard", roles: {
    architect: { provider: "anthropic", model: "a", availability: "known" },
    auditor: { provider: "openai", model: "o", availability: "known" },
    visionary: { provider: "google-antigravity", model: "g", availability: "known" }
  }, requireCrossProviderAuditor: true, maxAuditRounds: 2, retention: "summary", allowFullCouncil: true }),
  inspectState: () => Promise.resolve("healthy"),
  detectProvider: id => Promise.resolve({ provider: id, installed: true, auth: "authenticated", recovery: [] })
});

describe("status and CLI", () => {
  it("preserves a completed probe result when isolated-directory cleanup fails", async () => {
    let isolatedCwd: string | undefined;
    const removeDirectory = vi.fn(() => Promise.reject(Object.assign(new Error("busy"), { code: "EBUSY" })));
    try {
      await expect(withIsolatedProbeContext(
        { cwd: "C:/repo", runProcess: vi.fn() },
        context => { isolatedCwd = context.cwd; return Promise.resolve("verified"); },
        removeDirectory
      )).resolves.toBe("verified");
      expect(removeDirectory).toHaveBeenCalledWith(expect.stringContaining("three-aimigos-probe-"));
    } finally {
      if (isolatedCwd !== undefined) await rm(isolatedCwd, { recursive: true, force: true });
    }
  });

  it("is observational and never requests a billable probe", async () => {
    const inspect = vi.fn(() => Promise.resolve(report));
    expect((await runStatus({ inspect })).command).toBe("status");
    expect(inspect).toHaveBeenCalledWith({ allowProbe: false });
  });

  it("forwards models refresh probe permission only when explicitly enabled", async () => {
    const service = vi.fn(() => Promise.resolve({ refreshed: 3, verified: 0, unavailable: 0 }));
    await refreshModels({ allowProbe: false }, { refresh: service });
    await refreshModels({ allowProbe: true }, { refresh: service });
    expect(service.mock.calls).toEqual([[{ allowProbe: false }], [{ allowProbe: true }]]);
  });

  it("rejects impossible refresh counts and probe counts without permission", async () => {
    expect(() => validateModelsRefreshResult({ refreshed: 1, verified: 1, unavailable: 1 }, { allowProbe: true })).toThrow();
    expect(() => validateModelsRefreshResult({ refreshed: 3, verified: 1, unavailable: 0 }, { allowProbe: false })).toThrow();
    await expect(refreshModels({ allowProbe: false }, { refresh: () => Promise.resolve({ refreshed: 3, verified: 0, unavailable: 1 }) })).rejects.toThrow();
  });

  it("registers commands, preserves version, and returns report exit codes", async () => {
    const output: string[] = [];
    const refresh = vi.fn(() => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 }));
    const services = { doctor: () => Promise.resolve({ ...report, overall: "repairable" as const, exitCode: 1 as const, config: { status: "unavailable" as const }, providers: { ...report.providers, google: { selectedBackend: null, selected: null, alternateBackend: null, alternate: null } } }), status: () => Promise.resolve({ ...report, command: "status" as const }), refreshModels: refresh };
    expect(await runCli(["doctor", "--json"], { services, writeOut: value => output.push(value) })).toBe(1);
    expect(JSON.parse(output.join("")) as unknown).toMatchObject({ schemaVersion: 1 });
    output.length = 0;
    expect(await runCli(["models", "refresh"], { services, writeOut: value => output.push(value) })).toBe(0);
    expect(await runCli(["models", "refresh", "--allow-probe"], { services, writeOut: value => output.push(value) })).toBe(0);
    expect(refresh.mock.calls).toEqual([[{ allowProbe: false }], [{ allowProbe: true }]]);
    expect(await runCli(["--version"], { services, writeOut: value => output.push(value) })).toBe(0);
    expect(output.join("")).toContain("1.1.0-beta.16");
  });

  it("routes dashboard options without starting providers", async () => {
    const dashboard = vi.fn(() => Promise.resolve());
    const services = {
      doctor: () => Promise.resolve(report),
      status: () => Promise.resolve(report),
      refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 }),
      dashboard
    };

    expect(await runCli(["dashboard", "--port", "43125", "--no-open"], { services, writeOut: vi.fn() })).toBe(0);
    expect(await runCli(["dashboard"], { services, writeOut: vi.fn() })).toBe(0);
    expect(dashboard.mock.calls).toEqual([
      [{ port: 43125, openBrowser: false }],
      [{ port: undefined, openBrowser: true }]
    ]);
  });

  it("rejects invalid dashboard ports before starting the service", async () => {
    const dashboard = vi.fn(() => Promise.resolve());
    const services = {
      doctor: () => Promise.resolve(report),
      status: () => Promise.resolve(report),
      refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 }),
      dashboard
    };

    for (const port of ["0", "65536", "1.5", "not-a-port", "+3000", " 3000"]) {
      expect(await runCli(["dashboard", "--port", port], { services, writeOut: vi.fn(), writeErr: vi.fn() })).toBe(2);
    }
    expect(dashboard).not.toHaveBeenCalled();
  });

  it("keeps the dashboard CLI action pending until its service stops", async () => {
    let stop: (() => void) | undefined;
    const dashboard = vi.fn(() => new Promise<void>(resolve => { stop = resolve; }));
    const services = {
      doctor: () => Promise.resolve(report),
      status: () => Promise.resolve(report),
      refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 }),
      dashboard
    };
    let settled = false;

    const pending = runCli(["dashboard", "--no-open"], { services, writeOut: vi.fn() }).then(code => {
      settled = true;
      return code;
    });
    await vi.waitFor(() => { expect(dashboard).toHaveBeenCalledOnce(); });
    expect(settled).toBe(false);
    stop?.();
    await expect(pending).resolves.toBe(0);
  });

  it("runs the prerequisite check without a model probe", async () => {
    const output: string[] = [];
    const prerequisiteReport = await runPrerequisites({
      nodeVersion: "22.0.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve({ provider, installed: true, auth: provider === "google-gemini" ? "unknown" : "authenticated", recovery: provider === "google-gemini" ? ["authenticate"] : [] })
    });
    const prerequisites = vi.fn(() => Promise.resolve(prerequisiteReport));
    const services = { doctor: () => Promise.resolve(report), status: () => Promise.resolve(report), prerequisites, refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 }) };

    expect(await runCli(["prerequisites", "--json"], { services, writeOut: value => output.push(value) })).toBe(0);
    expect(prerequisites).toHaveBeenCalledOnce();
    expect(JSON.parse(output.join(""))).toMatchObject({ command: "prerequisites", overall: "ready" });
  });

  it("preserves configured provider requirements through CLI sanitation", async () => {
    const output: string[] = [];
    const prerequisiteReport = await runPrerequisites({
      nodeVersion: "22.0.0",
      loadConfig: () => Promise.resolve({
        schemaVersion: 1,
        profile: "full-council",
        roles: {
          architect: { provider: "anthropic", model: "claude-fable-5", availability: "verified" },
          auditor: { provider: "openai", model: "gpt-5.6-sol", availability: "verified" },
          visionary: { provider: "xai", model: "grok-4.6", availability: "verified" }
        },
        requireCrossProviderAuditor: true,
        maxAuditRounds: 2,
        retention: "summary",
        allowFullCouncil: true
      }),
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => provider === "google-gemini"
        ? Promise.reject(new Error("optional provider unavailable"))
        : Promise.resolve({ provider, installed: true, auth: "authenticated", recovery: [] })
    });
    const services = {
      doctor: () => Promise.resolve(report),
      status: () => Promise.resolve(report),
      prerequisites: () => Promise.resolve(prerequisiteReport),
      refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 })
    };

    expect(await runCli(["prerequisites", "--json"], { services, writeOut: value => output.push(value) })).toBe(0);
    const presented = JSON.parse(output.join("")) as { checks: Array<{ id: string; required: boolean; status: string }> };
    expect(presented.checks.find(check => check.id === "google-gemini")).toMatchObject({ required: false, status: "unknown" });
    expect(presented.checks.find(check => check.id === "xai")).toMatchObject({ required: true, status: "ready" });

    const textOutput: string[] = [];
    expect(await runCli(["prerequisites"], { services, writeOut: value => textOutput.push(value) })).toBe(0);
    expect(textOutput.join("")).toContain("Three AImigos prerequisites: Configured providers ready");
    expect(textOutput.join("")).toContain("Next: Run three-aimigos doctor to confirm project health.");
    expect(textOutput.join("")).not.toContain("Ready to initialize");
    expect(textOutput.join("")).not.toContain("then three-aimigos init");
  });

  it("fails closed without serializing malformed prerequisite reports", async () => {
    const output: string[] = [];
    const services = {
      doctor: () => Promise.resolve(report),
      status: () => Promise.resolve(report),
      prerequisites: () => Promise.resolve({ secret: "SECRET_PREREQUISITE" } as never),
      refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 })
    };

    expect(await runCli(["prerequisites", "--json"], { services, writeOut: value => output.push(value) })).toBe(2);
    expect(output.join("")).not.toContain("SECRET_PREREQUISITE");
    expect(output.join("")).toContain('"overall": "unsafe"');
    expect(output.join("")).toContain('"exitCode": 2');
    expect(output.join("")).toContain('"status": "unknown"');
    expect(output.join("")).toContain('"action": null');
  });

  it("rejects an injected ready report with an unknown required check", async () => {
    const output: string[] = [];
    const base = await runPrerequisites({
      nodeVersion: "22.0.0",
      loadConfig: () => Promise.resolve({
        schemaVersion: 1,
        profile: "full-council",
        roles: {
          architect: { provider: "anthropic", model: "claude-fable-5", availability: "verified" },
          auditor: { provider: "openai", model: "gpt-5.6-sol", availability: "verified" },
          visionary: { provider: "xai", model: "grok-4.6", availability: "verified" }
        },
        requireCrossProviderAuditor: true,
        maxAuditRounds: 2,
        retention: "summary",
        allowFullCouncil: true
      }),
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve({ provider, installed: true, auth: provider === "google-gemini" ? "unknown" : "authenticated", recovery: provider === "google-gemini" ? ["authenticate"] : [] })
    });
    const services = {
      doctor: () => Promise.resolve(report),
      status: () => Promise.resolve(report),
      prerequisites: () => Promise.resolve({ ...base, checks: base.checks.map(check => check.id === "anthropic" ? { ...check, status: "unknown" as const, action: null } : check) }),
      refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 })
    };

    expect(await runCli(["prerequisites", "--json"], { services, writeOut: value => output.push(value) })).toBe(2);
    expect(output.join("")).toContain('"overall": "unsafe"');
  });

  it("runs only local provider detection for the default prerequisite service", async () => {
    const validateModel = vi.fn();
    const invoke = vi.fn();
    const adapters = new Map<ProviderAdapter["id"], ProviderAdapter>();
    const detects = new Map<ProviderAdapter["id"], ReturnType<typeof vi.fn>>();
    for (const id of ["anthropic", "openai", "google-gemini", "xai"] as const) {
      const auth: ProviderAuthentication = id === "google-gemini" ? "unknown" : "authenticated";
      const recovery: ProviderStatus["recovery"] = id === "google-gemini" ? ["authenticate"] : [];
      const detect = vi.fn(() => Promise.resolve({ provider: id, installed: true, auth, recovery }));
      detects.set(id, detect);
      adapters.set(id, {
        id,
        displayName: id,
        detect,
        discoverModels: vi.fn(() => Promise.resolve([])),
        validateModel,
        invoke
      });
    }
    const runProcess = vi.fn(() => Promise.resolve({ exitCode: 0, stdout: "git version 2.0.0", stderr: "", timedOut: false, canceled: false }));
    const services = createDefaultCliServices("C:/repo", { registry: { get: id => adapters.get(id), all: () => [...adapters.values()] }, context: { cwd: "C:/repo", runProcess } });

    await expect(services.prerequisites?.()).resolves.toMatchObject({ overall: "ready", exitCode: 0 });
    expect(validateModel).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(runProcess).toHaveBeenCalledWith(expect.objectContaining({ command: "git", args: ["--version"] }));
    for (const detect of detects.values()) expect(detect).toHaveBeenCalledOnce();
  });

  it("keeps Commander and service failures in-band and secret-free", async () => {
    const out: string[] = []; const err: string[] = [];
    const services = { doctor: () => Promise.reject(new Error("SECRET")), status: () => Promise.resolve(report), refreshModels: () => Promise.resolve({ refreshed: Number.NaN, verified: 0, unavailable: 0 }) };
    expect(await runCli(["doctor", "--json"], { services, writeOut: value => out.push(value), writeErr: value => err.push(value) })).toBe(2);
    expect(out.join("")).toBe('{"error":"command failed"}\n');
    expect(await runCli(["unknown"], { services, writeOut: value => out.push(value), writeErr: value => err.push(value) })).toBe(2);
    expect(await runCli(["models", "refresh"], { services, writeOut: value => out.push(value), writeErr: value => err.push(value) })).toBe(2);
    expect(out.join("") + err.join("")).not.toContain("SECRET");
  });

  it("uses each adapter's approved model-validation contract in an isolated directory", async () => {
    const invoke = vi.fn();
    const validateModel = vi.fn(() => Promise.resolve({ modelId: "claude-probe", availability: "verified" as const, recovery: [] }));
    const adapter = { id: "anthropic" as const, displayName: "Anthropic", detect: vi.fn(), discoverModels: vi.fn(), validateModel, invoke };
    const registry = { get: (id: string) => id === "anthropic" ? adapter : undefined, all: () => [adapter] };
    const services = createDefaultCliServices("C:/repo", { registry, context: { cwd: "C:/repo", runProcess: vi.fn() }, candidates: [{ provider: "anthropic", id: "claude-probe" }], now: () => "2026-08-12T00:00:00.000Z" });
    await expect(services.refreshModels({ allowProbe: false })).resolves.toEqual({ refreshed: officialModels.length, verified: 0, unavailable: 0 });
    expect(invoke).not.toHaveBeenCalled();
    await services.refreshModels({ allowProbe: true });
    expect(invoke).not.toHaveBeenCalled();
    expect(validateModel).toHaveBeenCalledOnce();
    const [modelId, options] = (validateModel.mock.calls as unknown as Array<[string, ValidationOptions]>)[0] ?? [];
    expect(modelId).toBe("claude-probe");
    expect(options).toMatchObject({ allowBillableProbe: true });
    expect(options?.context.cwd).toMatch(/three-aimigos-probe-/);
    expect(options?.context.cwd).not.toBe("C:/repo");
  });

  it("records a thrown approved probe as unavailable without leaking it", async () => {
    const invoke = vi.fn();
    const validateModel = vi.fn(() => Promise.reject(new Error("SECRET_PROBE")));
    const adapter = { id: "anthropic" as const, displayName: "Anthropic", detect: vi.fn(), discoverModels: vi.fn(), validateModel, invoke };
    const registry = { get: (id: string) => id === "anthropic" ? adapter : undefined, all: () => [adapter] };
    const services = createDefaultCliServices("C:/repo", { registry, context: { cwd: "C:/repo", runProcess: vi.fn() }, candidates: [{ provider: "anthropic", id: "failed-probe" }], now: () => "2026-08-12T00:00:00.000Z" });
    await expect(services.refreshModels({ allowProbe: true })).resolves.toEqual({ refreshed: officialModels.length + 1, verified: 0, unavailable: 1 });
    expect(validateModel).toHaveBeenCalledTimes(1);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("fails closed on hostile Commander exitCode getters", async () => {
    const services = { doctor: () => Promise.reject(new Proxy(new Error("safe"), { get: () => { throw new Error("SECRET_EXIT"); } })), status: () => Promise.resolve(report), refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 }) };
    const output: string[] = [];
    expect(await runCli(["doctor", "--json"], { services, writeOut: value => output.push(value) })).toBe(2);
    expect(output.join("")).toBe('{"error":"command failed"}\n');
  });

  it("rejects arbitrary exitCode zero errors", async () => {
    const services = { doctor: () => Promise.reject(Object.assign(new Error("safe"), { exitCode: 0, code: "commander.helpDisplayed" })), status: () => Promise.resolve(report), refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 }) };
    expect(await runCli(["doctor"], { services, writeOut: vi.fn(), writeErr: vi.fn() })).toBe(2);
  });

  it("accepts genuine Commander help only for explicit help arguments", async () => {
    const output: string[] = [];
    const services = { doctor: () => Promise.reject(new CommanderError(0, "commander.helpDisplayed", "help")), status: () => Promise.resolve(report), refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 }) };
    expect(await runCli(["--help"], { services, writeOut: value => output.push(value) })).toBe(0);
    expect(await runCli(["help", "doctor"], { services, writeOut: value => output.push(value) })).toBe(0);
    expect(await runCli(["doctor"], { services, writeOut: value => output.push(value) })).toBe(2);
  });

  it("cannot forge help by mutating the caller's arguments after an action starts", async () => {
    const arguments_ = ["doctor"];
    const services = {
      doctor: () => {
        arguments_.push("--help");
        return Promise.reject(new CommanderError(0, "commander.helpDisplayed", "help"));
      },
      status: () => Promise.resolve(report),
      refreshModels: () => Promise.resolve({ refreshed: 1, verified: 0, unavailable: 0 })
    };
    expect(await runCli(arguments_, { services, writeOut: vi.fn(), writeErr: vi.fn() })).toBe(2);
    expect(await runCli(["--help"], { services, writeOut: vi.fn(), writeErr: vi.fn() })).toBe(0);
  });

  it("rejects dependency-container accessors without executing them", () => {
    for (const key of ["registry", "context", "candidates", "now"] as const) {
      let getterCalls = 0;
      const access = Object.defineProperty({}, key, {
        enumerable: true,
        get: () => {
          getterCalls += 1;
          throw new Error("SECRET_DEPENDENCY");
        }
      });
      expect(() => createDefaultCliServices("C:/repo", access)).toThrow("Invalid provider access dependencies");
      expect(getterCalls).toBe(0);
    }
  });

  it("preflights hostile candidates and invalid time before invoking adapters", async () => {
    const invoke = vi.fn();
    const validateModel = vi.fn();
    const adapter = { id: "anthropic" as const, displayName: "Anthropic", detect: vi.fn(), discoverModels: vi.fn(), validateModel, invoke };
    const get = vi.fn(() => adapter);
    const registry = { get, all: () => [adapter] };
    let getterCalls = 0;
    const hostileCandidate = Object.defineProperty({ id: "claude-probe" }, "provider", { enumerable: true, get: () => { getterCalls += 1; return "anthropic"; } });
    const sparse = Array(1) as { provider: "anthropic"; id: string }[];
    const indexedAccessor = Object.defineProperty([], "0", { enumerable: true, get: () => { getterCalls += 1; return { provider: "anthropic", id: "claude-probe" }; } }) as never;
    Object.defineProperty(indexedAccessor, "length", { value: 1 });
    const duplicate = [{ provider: "anthropic" as const, id: "claude-probe" }, { provider: "anthropic" as const, id: "claude-probe" }];
    const invalidCandidates = [[hostileCandidate], sparse, indexedAccessor, duplicate, new Proxy([{ provider: "anthropic" as const, id: "claude-probe" }], {})];
    for (const candidates of invalidCandidates) {
      const hostile = createDefaultCliServices("C:/repo", { registry, context: { cwd: "C:/repo", runProcess: vi.fn() }, candidates: candidates as never, now: () => "2026-08-12T00:00:00Z" });
      await expect(hostile.refreshModels({ allowProbe: true })).rejects.toThrow();
    }
    expect(getterCalls).toBe(0);
    const invalidNow = createDefaultCliServices("C:/repo", { registry, context: { cwd: "C:/repo", runProcess: vi.fn() }, candidates: [{ provider: "anthropic", id: "claude-probe" }], now: () => "not-a-date" });
    await expect(invalidNow.refreshModels({ allowProbe: true })).rejects.toThrow();
    expect(get).not.toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalled();
    expect(validateModel).not.toHaveBeenCalled();
  });

  it("counts only exact model-validation successes as verified", async () => {
    let availabilityGetterCalls = 0;
    const results: unknown[] = [
      { modelId: "other-model", availability: "verified", recovery: [] },
      { modelId: "claude-probe", availability: "unavailable", recovery: [] },
      { modelId: "claude-probe", availability: "verified", recovery: ["retry"] },
      { modelId: "claude-probe", availability: "verified", recovery: [], diagnostics: "fallback" },
      Object.defineProperty({ modelId: "claude-probe", recovery: [] }, "availability", { enumerable: true, get: () => { availabilityGetterCalls += 1; return "verified"; } }),
      new Proxy({ modelId: "claude-probe", availability: "verified", recovery: [] }, { get: () => { throw new Error("SECRET_GETTER"); } }),
      { modelId: "claude-probe", availability: "verified", recovery: [] }
    ];
    for (const [index, result] of results.entries()) {
      const adapter = { id: "anthropic" as const, displayName: "Anthropic", detect: vi.fn(), discoverModels: vi.fn(), validateModel: vi.fn(() => Promise.resolve(result as never)), invoke: vi.fn() };
      const registry = { get: () => adapter, all: () => [adapter] };
      const services = createDefaultCliServices("C:/repo", { registry, context: { cwd: "C:/repo", runProcess: vi.fn() }, candidates: [{ provider: "anthropic", id: "claude-probe" }], now: () => "2026-08-12T01:02:03+01:00" });
      await expect(services.refreshModels({ allowProbe: true })).resolves.toMatchObject(index === results.length - 1 ? { verified: 1, unavailable: 0 } : { verified: 0, unavailable: 1 });
    }
    expect(availabilityGetterCalls).toBe(0);
  });

  it("validates with a frozen adapter snapshot as the receiver", async () => {
    const adapter = { id: "anthropic" as const, helper(this: { id: string }) { return this.id; }, validateModel(this: { helper(): string }, modelId: string) { return Promise.resolve({ modelId, availability: Object.isFrozen(this) && this.helper() === "anthropic" ? "verified" as const : "unavailable" as const, recovery: [] }); } };
    const registry = { get: () => adapter, all: () => [adapter] };
    const services = createDefaultCliServices("C:/repo", { registry: registry as never, context: { cwd: "C:/repo", runProcess: vi.fn() }, candidates: [{ provider: "anthropic", id: "claude-probe" }], now: () => "2026-08-12T00:00:00Z" });
    const pending = services.refreshModels({ allowProbe: true });
    adapter.id = "openai" as never;
    await expect(pending).resolves.toMatchObject({ verified: 1, unavailable: 0 });
  });

  it("rejects adapter accessors without executing them", async () => {
    let getterCalls = 0;
    const adapter = Object.defineProperty({ id: "anthropic" }, "validateModel", { enumerable: true, get: () => { getterCalls += 1; return vi.fn(); } });
    const registry = { get: () => adapter, all: () => [adapter] };
    const services = createDefaultCliServices("C:/repo", { registry: registry as never, context: { cwd: "C:/repo", runProcess: vi.fn() }, candidates: [{ provider: "anthropic", id: "claude-probe" }], now: () => "2026-08-12T00:00:00Z" });
    await expect(services.refreshModels({ allowProbe: true })).rejects.toThrow();
    expect(getterCalls).toBe(0);
  });

  it("validates and renders the complete refresh result", async () => {
    const output: string[] = [];
    const services = { doctor: () => Promise.resolve(report), status: () => Promise.resolve(report), refreshModels: () => Promise.resolve({ refreshed: 4, verified: 1, unavailable: 2 }) };
    expect(await runCli(["models", "refresh", "--allow-probe"], { services, writeOut: value => output.push(value) })).toBe(0);
    expect(output.join("")).toBe("Models refreshed: 4\nVerified: 1\nUnavailable: 2\n");
    const malformed = { ...services, refreshModels: () => Promise.resolve({ refreshed: 4, verified: 1, unavailable: 2, secret: true } as never) };
    expect(await runCli(["models", "refresh"], { services: malformed, writeOut: vi.fn(), writeErr: vi.fn() })).toBe(2);
  });
});
