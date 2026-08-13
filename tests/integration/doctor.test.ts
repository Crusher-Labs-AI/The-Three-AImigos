import { describe, expect, it } from "vitest";
import { HealthReportSchema, runDoctor, sanitizeHealthReport, type HealthDependencies } from "../../src/application/doctor.js";
import { presentReport } from "../../src/ui/presenter.js";

const config = {
  schemaVersion: 1, profile: "standard",
  roles: {
    architect: { provider: "anthropic", model: "claude", availability: "known" },
    auditor: { provider: "openai", model: "gpt", availability: "known" },
    visionary: { provider: "google-gemini", model: "gemini", availability: "known" }
  },
  requireCrossProviderAuditor: true, maxAuditRounds: 2, retention: "summary", allowFullCouncil: true
} as const;

const healthy = (overrides: Partial<HealthDependencies> = {}): HealthDependencies => ({
  loadConfig: () => Promise.resolve(config),
  inspectState: () => Promise.resolve("healthy"),
  detectProvider: id => Promise.resolve({ provider: id, installed: true, auth: "authenticated", recovery: [] }),
  ...overrides
});

describe("doctor", () => {
  it("reports each backend separately and succeeds when required providers are healthy", async () => {
    const report = await runDoctor(healthy());
    expect(report.exitCode).toBe(0);
    expect(report.providers.google.selectedBackend).toBe("google-gemini");
    expect(report.providers.google.alternate?.provider).toBe("google-antigravity");
    expect(report.providers.xai.required).toBe(false);
  });

  it("does not substitute the alternate Google backend or fail for optional xAI", async () => {
    const report = await runDoctor(healthy({ detectProvider: id => Promise.resolve({
      provider: id, installed: id !== "xai", auth: id === "google-gemini" ? "unauthenticated" : id === "xai" ? "unknown" : "authenticated",
      recovery: id === "google-gemini" ? ["authenticate"] : id === "xai" ? ["continue-without-role"] : []
    }) }));
    expect(report.exitCode).toBe(1);
    expect(report.providers.google.selected?.status).toBe("auth-required");
    expect(report.providers.google.alternate?.status).toBe("healthy");
    expect(report.providers.xai.status).not.toBe("healthy");
  });

  it("uses exit 2 for invalid configuration and corrupt state", async () => {
    expect((await runDoctor(healthy({ loadConfig: () => Promise.resolve({ secret: "bad" }) }))).exitCode).toBe(2);
    expect((await runDoctor(healthy({ inspectState: () => Promise.resolve("corrupt") }))).exitCode).toBe(2);
  });

  it("fails closed on unknown provider and recovery values", async () => {
    const report = await runDoctor(healthy({ detectProvider: () => Promise.resolve({ provider: "evil", installed: true, auth: "authenticated", recovery: ["echo SECRET"] }) }));
    const json = presentReport(report, "json");
    expect(report.exitCode).toBe(2);
    expect(json).not.toContain("evil");
    expect(json).not.toContain("SECRET");
  });

  it("fails closed on contradictory provider health and hostile report input", async () => {
    const contradictory = await runDoctor(healthy({ detectProvider: id => Promise.resolve({ provider: id, installed: true, auth: "authenticated", health: "unavailable", recovery: [] }) }));
    expect(contradictory.exitCode).toBe(2);
    const hostile = new Proxy({}, { get: () => { throw new Error("SECRET"); } });
    const sanitized = sanitizeHealthReport(hostile, "status");
    expect(HealthReportSchema.safeParse(sanitized).success).toBe(true);
    expect(JSON.stringify(sanitized)).not.toContain("SECRET");
  });

  it("uses nullable Google reports when no backend can be selected", async () => {
    const report = await runDoctor(healthy({ loadConfig: () => Promise.resolve({ ...config, roles: { ...config.roles, visionary: { provider: "anthropic", model: "claude", availability: "known" } } }) }));
    expect(report.providers.google).toMatchObject({ selectedBackend: null, selected: null, alternateBackend: null, alternate: null });
    expect(presentReport(report, "text")).not.toContain("Google Gemini");
    const json = JSON.parse(presentReport(report, "json")) as { providers: { google: { selected: unknown } } };
    expect(json.providers.google.selected).toBeNull();
  });

  it("derives concise text and deterministic redacted JSON from the same report", async () => {
    const report = await runDoctor(healthy());
    const json = presentReport(report, "json");
    const parsed = JSON.parse(json) as typeof report;
    expect(parsed).toEqual(report);
    expect(json.endsWith("\n")).toBe(true);
    expect(json).not.toContain(String.fromCharCode(27));
    expect(json).not.toMatch(/credential|stdout|stderr|stack|C:\\\\Users/i);
    expect(presentReport(report, "text")).toContain("Google Gemini: Healthy");
  });
});
