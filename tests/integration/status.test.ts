import { describe, expect, it, vi } from "vitest";
import { runDoctor } from "../../src/application/doctor.js";
import { runStatus } from "../../src/application/status.js";
import { refreshModels } from "../../src/application/models.js";
import { runCli } from "../../src/cli.js";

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
  it("is observational and never requests a billable probe", async () => {
    const inspect = vi.fn(() => Promise.resolve(report));
    expect((await runStatus({ inspect })).command).toBe("status");
    expect(inspect).toHaveBeenCalledWith({ allowProbe: false });
  });

  it("forwards models refresh probe permission only when explicitly enabled", async () => {
    const service = vi.fn(() => Promise.resolve({ refreshed: 3 }));
    await refreshModels({ allowProbe: false }, { refresh: service });
    await refreshModels({ allowProbe: true }, { refresh: service });
    expect(service.mock.calls).toEqual([[{ allowProbe: false }], [{ allowProbe: true }]]);
  });

  it("registers commands, preserves version, and returns report exit codes", async () => {
    const output: string[] = [];
    const refresh = vi.fn(() => Promise.resolve({ refreshed: 1 }));
    const services = { doctor: () => Promise.resolve({ ...report, exitCode: 1 as const }), status: () => Promise.resolve({ ...report, command: "status" as const }), refreshModels: refresh };
    expect(await runCli(["doctor", "--json"], { services, write: value => output.push(value) })).toBe(1);
    expect(JSON.parse(output.join("")) as unknown).toMatchObject({ schemaVersion: 1 });
    output.length = 0;
    expect(await runCli(["models", "refresh"], { services, write: value => output.push(value) })).toBe(0);
    expect(await runCli(["models", "refresh", "--allow-probe"], { services, write: value => output.push(value) })).toBe(0);
    expect(refresh.mock.calls).toEqual([[{ allowProbe: false }], [{ allowProbe: true }]]);
    expect(await runCli(["--version"], { services, write: value => output.push(value) })).toBe(0);
    expect(output.join("")).toContain("0.1.0-alpha.0");
  });
});
