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
  // Regression: a real Gemini CLI is installed but cannot report authentication. Before this
  // was fixed, the resulting status/recovery pair was rejected, runDoctor escalated to exit
  // code 2, sanitizeHealthReport recomputed 1, and the mismatch discarded the entire report --
  // erasing accurate Anthropic/OpenAI rows and claiming "unsafe" for a healthy configuration.
  const undeterminedGemini = (): HealthDependencies => healthy({
    detectProvider: id => Promise.resolve(id === "google-gemini"
      ? { provider: id, installed: true, auth: "unknown", version: "0.55.1", recovery: ["authenticate"] }
      : { provider: id, installed: true, auth: "authenticated", recovery: [] })
  });

  it("keeps accurate rows when the Gemini CLI cannot report authentication", async () => {
    const report = sanitizeHealthReport(await runDoctor(undeterminedGemini()), "doctor");
    expect(report.config.status).toBe("healthy");
    expect(report.overall).toBe("repairable");
    expect(report.exitCode).toBe(1);
    expect(report.providers.anthropic.status).toBe("healthy");
    expect(report.providers.openai.status).toBe("healthy");
    expect(report.providers.google.selectedBackend).toBe("google-gemini");
    expect(report.providers.google.selected).toMatchObject({ status: "unknown", recoveryAction: "authenticate" });
    expect(presentReport(report, "text")).not.toContain("Unsafe configuration");
  });

  it("preserves a stricter producer verdict instead of discarding the whole report", async () => {
    const raw = await runDoctor(undeterminedGemini());
    // A producer that escalates beyond this recomputation keeps its verdict and its rows.
    const strict = sanitizeHealthReport({ ...raw, exitCode: 2, overall: "unsafe" }, "doctor");
    expect(strict.exitCode).toBe(2);
    expect(strict.config.status).toBe("healthy");
    expect(strict.providers.anthropic.status).toBe("healthy");
  });

  it("still rejects a report claiming better health than its data supports", async () => {
    const raw = await runDoctor(undeterminedGemini());
    const forged = sanitizeHealthReport({ ...raw, exitCode: 0, overall: "healthy" }, "doctor");
    expect(forged.overall).toBe("unsafe");
    expect(forged.config.status).toBe("unsafe");
    expect(forged.providers.anthropic.status).toBe("unknown");
  });

  it("reports each backend separately and succeeds when required providers are healthy", async () => {
    const report = await runDoctor(healthy());
    expect(report.exitCode).toBe(0);
    expect(report.providers.google.selectedBackend).toBe("google-gemini");
    expect(report.providers.google.alternate?.provider).toBe("google-antigravity");
    expect(report.providers.xai.required).toBe(false);
    expect(report.providers.anthropic).toMatchObject({ recoveryAction: null, recoveryCommand: null });
  });

  it("derives required providers from the configured role lineup", async () => {
    const grokConfig = {
      ...config,
      roles: {
        architect: { provider: "openai", model: "gpt-5.6-sol", availability: "verified" },
        auditor: { provider: "anthropic", model: "claude-fable-5", availability: "verified" },
        visionary: { provider: "xai", model: "grok-4.6", availability: "verified" }
      }
    } as const;
    const report = await runDoctor(healthy({ loadConfig: () => Promise.resolve(grokConfig) }));

    expect(report).toMatchObject({
      config: { status: "healthy" },
      overall: "healthy",
      exitCode: 0,
      providers: {
        anthropic: { required: true },
        openai: { required: true },
        google: { selectedBackend: null, selected: null, alternateBackend: null, alternate: null },
        xai: { required: true, status: "healthy" }
      }
    });
    expect(sanitizeHealthReport(report)).toEqual(report);
  });

  it("requires installation when a configured Grok role has no xAI CLI", async () => {
    const grokConfig = {
      ...config,
      roles: {
        architect: { provider: "openai", model: "gpt-5.6-sol", availability: "verified" },
        auditor: { provider: "anthropic", model: "claude-fable-5", availability: "verified" },
        visionary: { provider: "xai", model: "grok-4.6", availability: "verified" }
      }
    } as const;
    const report = await runDoctor(healthy({
      loadConfig: () => Promise.resolve(grokConfig),
      detectProvider: id => Promise.resolve(id === "xai"
        ? { provider: id, installed: false, auth: "unknown", health: "optional-unavailable", recovery: ["continue-without-role"] }
        : { provider: id, installed: true, auth: "authenticated", recovery: [] })
    }));

    expect(report).toMatchObject({ overall: "repairable", exitCode: 1 });
    expect(report.providers.xai).toMatchObject({
      required: true,
      status: "install-required",
      recoveryAction: "install-provider",
      recoveryCommand: "Install the provider CLI, then run three-aimigos doctor"
    });
    expect(sanitizeHealthReport(report)).toEqual(report);
  });

  it("does not block on an unavailable provider that has no configured role", async () => {
    const noOpenAiConfig = {
      ...config,
      roles: {
        architect: { provider: "anthropic", model: "claude", availability: "known" },
        auditor: { provider: "google-gemini", model: "gemini", availability: "known" },
        visionary: { provider: "xai", model: "grok", availability: "known" }
      }
    } as const;
    const report = await runDoctor(healthy({
      loadConfig: () => Promise.resolve(noOpenAiConfig),
      detectProvider: id => Promise.resolve(id === "openai"
        ? { provider: id, installed: false, auth: "unknown", recovery: ["install-provider"] }
        : { provider: id, installed: true, auth: "authenticated", recovery: [] })
    }));

    expect(report).toMatchObject({ overall: "healthy", exitCode: 0 });
    expect(report.providers.openai).toMatchObject({ required: false, status: "install-required" });
    expect(report.providers.xai.required).toBe(true);
  });

  it("marks both Google backends required when both have configured roles", async () => {
    const dualGoogleConfig = {
      ...config,
      roles: {
        architect: { provider: "anthropic", model: "claude", availability: "known" },
        auditor: { provider: "google-gemini", model: "gemini", availability: "known" },
        visionary: { provider: "google-antigravity", model: "antigravity", availability: "known" }
      }
    } as const;
    const report = await runDoctor(healthy({ loadConfig: () => Promise.resolve(dualGoogleConfig) }));

    expect(report).toMatchObject({ overall: "healthy", exitCode: 0 });
    expect(report.providers.google.selected).toMatchObject({ required: true, status: "healthy" });
    expect(report.providers.google.alternate).toMatchObject({ required: true, status: "healthy" });
    expect(report.providers.openai.required).toBe(false);
  });

  it("does not substitute the alternate Google backend or fail for optional xAI", async () => {
    const report = await runDoctor(healthy({ detectProvider: id => Promise.resolve({
      provider: id, installed: id !== "xai", auth: id === "google-gemini" ? "unauthenticated" : id === "xai" ? "unknown" : "authenticated",
      recovery: id === "google-gemini" ? ["authenticate"] : id === "xai" ? ["continue-without-role"] : []
    }) }));
    expect(report.exitCode).toBe(1);
    expect(report.providers.google.selected?.status).toBe("auth-required");
    expect(report.providers.google.selected).toMatchObject({ recoveryAction: "authenticate", recoveryCommand: "Authenticate with the provider CLI, then run three-aimigos doctor" });
    expect(report.providers.google.alternate?.status).toBe("healthy");
    expect(report.providers.xai.status).not.toBe("healthy");
    expect(report.providers.xai).toMatchObject({ recoveryAction: "continue-without-role", recoveryCommand: "Run three-aimigos configure" });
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

  it("reconstructs canonical reports and rejects cross-field contradictions", async () => {
    const valid = await runDoctor(healthy());
    const hostile = structuredClone(valid);
    hostile.providers.anthropic.label = "SECRET_LABEL";
    hostile.providers.anthropic.recoveryCommand = "echo SECRET_COMMAND";
    hostile.providers.anthropic.required = false;
    if (hostile.providers.google.selected !== null) hostile.providers.google.selected.required = false;
    hostile.overall = "repairable";
    hostile.exitCode = 1;
    const sanitized = sanitizeHealthReport(hostile, "status");
    expect(sanitized).toMatchObject({ command: "status", overall: "unsafe", exitCode: 2, config: { status: "unsafe" } });
    expect(JSON.stringify(sanitized)).not.toMatch(/SECRET_LABEL|SECRET_COMMAND/);
  });

  it("canonicalizes schema-valid external display and recovery strings", async () => {
    const hostile = structuredClone(await runDoctor(healthy()));
    hostile.providers.anthropic.label = "SECRET_LABEL";
    hostile.providers.anthropic.recoveryCommand = "SECRET_COMMAND";
    const sanitized = sanitizeHealthReport(hostile);
    expect(sanitized).toMatchObject({ overall: "healthy", exitCode: 0, providers: { anthropic: { label: "Anthropic", recoveryCommand: null } } });
    expect(JSON.stringify(sanitized)).not.toMatch(/SECRET_LABEL|SECRET_COMMAND/);
  });

  it("rejects swapped provider identities and Google selected/alternate mismatches", async () => {
    const valid = await runDoctor(healthy());
    const swapped = structuredClone(valid);
    swapped.providers.anthropic.provider = "openai";
    swapped.providers.google.selectedBackend = "google-antigravity";
    expect(sanitizeHealthReport(swapped).exitCode).toBe(2);
  });

  it("enforces the provider state/recovery matrix and maps absent xAI unavailable", async () => {
    const contradictory = await runDoctor(healthy({ detectProvider: id => Promise.resolve(id === "xai"
      ? { provider: id, installed: false, auth: "unknown", health: "optional-unavailable", recovery: ["continue-without-role"] }
      : { provider: id, installed: true, auth: "authenticated", recovery: ["retry"] }) }));
    expect(contradictory.exitCode).toBe(2);
    expect(contradictory.providers.xai.status).toBe("unavailable");
  });

  it("guards hostile config error metadata", async () => {
    const error = new Proxy(new Error("safe"), { has: () => true, get: () => { throw new Error("SECRET_CODE"); } });
    const report = await runDoctor(healthy({ loadConfig: () => Promise.reject(error) }));
    expect(report.exitCode).toBe(2);
    expect(JSON.stringify(report)).not.toContain("SECRET_CODE");
  });

  it("distinguishes transient unavailability from true installation absence", async () => {
    const cases = [
      { value: { installed: false, auth: "unknown", health: "unavailable", recovery: ["retry"] }, status: "unavailable", exitCode: 1 },
      { value: { installed: false, auth: "unknown", recovery: ["retry"] }, status: "unknown", exitCode: 1 },
      { value: { installed: false, auth: "unknown", recovery: ["install-provider"] }, status: "install-required", exitCode: 1 },
      { value: { installed: true, auth: "authenticated", health: "unavailable", recovery: ["retry"] }, status: "unavailable", exitCode: 1 }
    ] as const;
    for (const item of cases) {
      const result = await runDoctor(healthy({ detectProvider: id => Promise.resolve(id === "anthropic" ? { provider: id, ...item.value } : { provider: id, installed: true, auth: "authenticated", recovery: [] }) }));
      expect(result.providers.anthropic.status).toBe(item.status);
      expect(result.exitCode).toBe(item.exitCode);
    }
    const xai = await runDoctor(healthy({ detectProvider: id => Promise.resolve(id === "xai"
      ? { provider: id, installed: false, auth: "unknown", health: "optional-unavailable", recovery: ["retry"] }
      : { provider: id, installed: true, auth: "authenticated", recovery: [] }) }));
    expect(xai.providers.xai.status).toBe("unavailable");
    expect(xai.exitCode).toBe(0);
  });

  it("preserves one canonical provider-specific recovery action and rejects mismatches", async () => {
    const install = await runDoctor(healthy({ detectProvider: id => Promise.resolve(id === "anthropic"
      ? { provider: id, installed: false, auth: "unknown", recovery: ["install-provider"] }
      : { provider: id, installed: true, auth: "authenticated", recovery: [] }) }));
    expect(install.providers.anthropic).toMatchObject({ recoveryAction: "install-provider", recoveryCommand: "Install the provider CLI, then run three-aimigos doctor" });
    const transient = await runDoctor(healthy({ detectProvider: id => Promise.resolve(id === "anthropic"
      ? { provider: id, installed: true, auth: "authenticated", health: "unavailable", recovery: ["retry"] }
      : { provider: id, installed: true, auth: "authenticated", recovery: [] }) }));
    expect(transient.providers.anthropic).toMatchObject({ status: "unavailable", recoveryAction: "retry", recoveryCommand: "Run three-aimigos doctor again" });
    const google = await runDoctor(healthy({ detectProvider: id => Promise.resolve(id === "google-gemini"
      ? { provider: id, installed: true, auth: "unknown", health: "unavailable", recovery: ["reconfigure-google-backend"] }
      : { provider: id, installed: true, auth: "authenticated", recovery: [] }) }));
    expect(google.providers.google.selected).toMatchObject({ recoveryAction: "reconfigure-google-backend", recoveryCommand: "Run three-aimigos configure" });
    const hostile = structuredClone(transient);
    hostile.providers.anthropic.recoveryAction = "authenticate";
    hostile.providers.anthropic.recoveryCommand = "SECRET";
    expect(sanitizeHealthReport(hostile).exitCode).toBe(2);
  });

  it("enforces config and Google report pair invariants", async () => {
    const valid = await runDoctor(healthy());
    for (const status of ["invalid", "unavailable"] as const) {
      const contradictory = structuredClone(valid);
      contradictory.config.status = status;
      contradictory.overall = status === "invalid" ? "unsafe" : "repairable";
      contradictory.exitCode = status === "invalid" ? 2 : 1;
      expect(sanitizeHealthReport(contradictory).config.status).toBe("unsafe");
    }
    const unsafe = await runDoctor(healthy({ inspectState: () => Promise.resolve("corrupt") }));
    expect(unsafe.config.status).toBe("unsafe");
    expect(unsafe.providers.google.selectedBackend).toBe("google-gemini");
    expect(sanitizeHealthReport(unsafe)).toEqual(unsafe);
  });
});
