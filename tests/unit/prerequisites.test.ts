import { describe, expect, it } from "vitest";

import { runPrerequisites, sanitizePrerequisitesReport } from "../../src/application/prerequisites.js";

const providerStatus = (provider: "anthropic" | "openai" | "google-gemini" | "xai", installed: boolean, auth: "authenticated" | "unauthenticated" | "unknown") => ({
  provider,
  installed,
  auth,
  recovery: installed ? auth === "authenticated" ? [] : ["authenticate"] : ["install-provider"]
});

const xaiLineup = {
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
} as const;

const geminiLineup = {
  ...xaiLineup,
  roles: {
    ...xaiLineup.roles,
    visionary: { provider: "google-gemini", model: "gemini-3.5-flash", availability: "verified" }
  }
} as const;

describe("prerequisites", () => {
  it("accepts installed Gemini CLI without making a billable authentication probe", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "google-gemini"
        ? providerStatus(provider, true, "unknown")
        : provider === "xai"
          ? providerStatus(provider, false, "unknown")
          : providerStatus(provider, true, "authenticated"))
    });

    expect(report).toMatchObject({ schemaVersion: 2, command: "prerequisites", overall: "ready", exitCode: 0, providerRequirement: { mode: "bootstrap", minimum: 3, total: 4 } });
    expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({ status: "verification-required", required: false });
    expect(report.checks.find(check => check.id === "xai")).toMatchObject({ status: "install-required", required: false });
  });

  it("accepts any three usable provider CLIs before project initialization", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "google-gemini"
        ? providerStatus(provider, false, "unknown")
        : providerStatus(provider, true, "authenticated"))
    });

    expect(report).toMatchObject({ schemaVersion: 2, command: "prerequisites", overall: "ready", exitCode: 0, providerRequirement: { mode: "bootstrap", minimum: 3, total: 4 } });
    expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({ status: "install-required", required: false });
    expect(report.checks.find(check => check.id === "xai")).toMatchObject({ status: "ready", required: false });
  });

  it("reports interchangeable recovery choices when only two provider CLIs are usable", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "google-gemini" || provider === "xai"
        ? providerStatus(provider, false, "unknown")
        : providerStatus(provider, true, "authenticated"))
    });

    expect(report).toMatchObject({ overall: "action-required", exitCode: 1, providerRequirement: { mode: "bootstrap", minimum: 3, total: 4 } });
    expect(report.checks.filter(check => check.id !== "node" && check.id !== "git").every(check => !check.required)).toBe(true);
    expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({ status: "install-required" });
    expect(report.checks.find(check => check.id === "xai")).toMatchObject({ status: "install-required" });
  });

  it("derives required providers from an initialized project's configured lineup", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      loadConfig: () => Promise.resolve(xaiLineup),
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => provider === "google-gemini"
        ? Promise.reject(new Error("optional probe unavailable"))
        : Promise.resolve(providerStatus(provider, true, "authenticated"))
    });

    expect(report).toMatchObject({ schemaVersion: 2, command: "prerequisites", overall: "ready", exitCode: 0, providerRequirement: { mode: "configured", providers: ["anthropic", "openai", "xai"] } });
    expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({ status: "unknown", required: false, action: null });
    expect(report.checks.find(check => check.id === "xai")).toMatchObject({ status: "ready", required: true });
  });

  it("blocks when a provider required by the configured lineup is missing", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      loadConfig: () => Promise.resolve(xaiLineup),
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(providerStatus(provider, provider !== "xai", "authenticated"))
    });

    expect(report).toMatchObject({ command: "prerequisites", overall: "action-required", exitCode: 1 });
    expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({ required: false });
    expect(report.checks.find(check => check.id === "xai")).toMatchObject({ status: "install-required", required: true });
  });

  it("provides Grok installation recovery when configured xAI is genuinely missing", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      loadConfig: () => Promise.resolve(xaiLineup),
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "xai"
        ? { provider, installed: false, auth: "unknown", health: "optional-unavailable", recovery: ["install-provider"] }
        : providerStatus(provider, true, "authenticated"))
    });

    expect(report).toMatchObject({ overall: "action-required", exitCode: 1, providerRequirement: { mode: "configured", providers: ["anthropic", "openai", "xai"] } });
    expect(report.checks.find(check => check.id === "xai")).toMatchObject({
      status: "install-required",
      required: true,
      action: "Install Grok Build from https://x.ai/cli, reopen the terminal, then run grok --version."
    });
  });

  it("provides Grok installation recovery with two usable bootstrap providers", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "google-gemini"
        ? { provider, installed: false, auth: "unknown", health: "unavailable", recovery: ["install-provider"] }
        : provider === "xai"
          ? { provider, installed: false, auth: "unknown", health: "optional-unavailable", recovery: ["install-provider"] }
          : providerStatus(provider, true, "authenticated"))
    });

    expect(report).toMatchObject({ overall: "action-required", exitCode: 1, providerRequirement: { mode: "bootstrap", minimum: 3, total: 4 } });
    expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({ status: "install-required", required: false });
    expect(report.checks.find(check => check.id === "xai")).toMatchObject({
      status: "install-required",
      required: false,
      action: "Install Grok Build from https://x.ai/cli, reopen the terminal, then run grok --version."
    });
  });

  it("provides installation recovery when configured Gemini is genuinely missing", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      loadConfig: () => Promise.resolve(geminiLineup),
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "google-gemini"
        ? { provider, installed: false, auth: "unknown", health: "unavailable", recovery: ["install-provider"] }
        : providerStatus(provider, true, "authenticated"))
    });

    expect(report).toMatchObject({ overall: "action-required", exitCode: 1, providerRequirement: { mode: "configured", providers: ["anthropic", "openai", "google-gemini"] } });
    expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({
      status: "install-required",
      required: true,
      action: "Install Gemini CLI: npm install -g @google/gemini-cli"
    });
  });

  it("provides Gemini installation recovery when only two bootstrap providers are usable", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "google-gemini"
        ? { provider, installed: false, auth: "unknown", health: "unavailable", recovery: ["install-provider"] }
        : provider === "xai"
          ? providerStatus(provider, false, "unknown")
          : providerStatus(provider, true, "authenticated"))
    });

    expect(report).toMatchObject({ overall: "action-required", exitCode: 1, providerRequirement: { mode: "bootstrap", minimum: 3, total: 4 } });
    expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({
      status: "install-required",
      required: false,
      action: "Install Gemini CLI: npm install -g @google/gemini-cli"
    });
  });

  it("fails closed for ambiguous missing-provider recovery shapes", async () => {
    const ambiguousRecoveries = [
      ["retry"],
      [],
      ["not-a-recovery"],
      ["install-provider", "retry"],
      ["install-provider", "authenticate"]
    ];

    for (const recovery of ambiguousRecoveries) {
      const report = await runPrerequisites({
        nodeVersion: "22.1.0",
        loadConfig: () => Promise.resolve(geminiLineup),
        gitInstalled: () => Promise.resolve("installed"),
        detectProvider: provider => Promise.resolve(provider === "google-gemini"
          ? { provider, installed: false, auth: "unknown", health: "unavailable", recovery }
          : providerStatus(provider, true, "authenticated"))
      });

      expect(report).toMatchObject({ overall: "unsafe", exitCode: 2 });
      expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({ status: "unknown", required: true, action: null });
    }
  });

  it("preserves configured requirements when a required provider diagnostic is unsafe", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      loadConfig: () => Promise.resolve(xaiLineup),
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => provider === "xai"
        ? Promise.reject(new Error("diagnostic failed"))
        : Promise.resolve(providerStatus(provider, true, "authenticated"))
    });
    const sanitized = sanitizePrerequisitesReport(report);

    expect(sanitized).toMatchObject({ schemaVersion: 2, overall: "unsafe", exitCode: 2, providerRequirement: { mode: "configured", providers: ["anthropic", "openai", "xai"] } });
    expect(sanitized.checks.find(check => check.id === "google-gemini")).toMatchObject({ required: false });
    expect(sanitized.checks.find(check => check.id === "xai")).toMatchObject({ status: "unknown", required: true });
  });

  it("rejects forged bootstrap requirement flags", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(providerStatus(provider, true, "authenticated"))
    });
    const forged = {
      ...report,
      checks: report.checks.map(check => check.id === "anthropic" ? { ...check, required: true } : check)
    };

    const sanitized = sanitizePrerequisitesReport(forged);
    expect(sanitized).toMatchObject({ schemaVersion: 2, overall: "unsafe", exitCode: 2, providerRequirement: { mode: "bootstrap", minimum: 3, total: 4 } });
    expect(sanitized.checks.filter(check => check.id !== "node" && check.id !== "git").every(check => !check.required)).toBe(true);
  });

  it("rejects a forged switch from bootstrap quorum to configured mode", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(providerStatus(provider, true, "authenticated"))
    });
    const forged = {
      ...report,
      providerRequirement: { mode: "configured", providers: ["anthropic"] },
      checks: report.checks.map(check => check.id === "anthropic" ? { ...check, required: true } : check)
    };

    expect(sanitizePrerequisitesReport(forged)).toMatchObject({ schemaVersion: 2, overall: "unsafe", exitCode: 2, providerRequirement: { mode: "bootstrap" } });
  });

  it("blocks initialization until required CLI installation and authentication are complete", async () => {
    const report = await runPrerequisites({
      nodeVersion: "20.0.0",
      gitInstalled: () => Promise.resolve("missing"),
      detectProvider: provider => Promise.resolve(provider === "anthropic"
        ? providerStatus(provider, false, "unknown")
        : provider === "openai"
          ? providerStatus(provider, true, "unauthenticated")
          : providerStatus(provider, true, "authenticated"))
    });

    expect(report).toMatchObject({ overall: "action-required", exitCode: 1 });
    expect(report.checks.find(check => check.id === "node")).toMatchObject({ status: "install-required" });
    expect(report.checks.find(check => check.id === "git")).toMatchObject({ status: "install-required" });
    expect(report.checks.find(check => check.id === "anthropic")).toMatchObject({ status: "install-required" });
    expect(report.checks.find(check => check.id === "openai")).toMatchObject({ status: "auth-required" });
  });

  it("always supplies a next action when local authentication status is indeterminate", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(providerStatus(provider, true, "unknown"))
    });

    for (const item of report.checks.filter(check => check.status === "verification-required")) {
      expect(item.action).toMatch(/run/i);
    }
    expect(report).toMatchObject({ overall: "action-required", exitCode: 1 });
  });

  it("fails closed when required provider detection is malformed", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "anthropic" || provider === "xai"
        ? { provider, installed: "yes", auth: "authenticated", recovery: [] }
        : providerStatus(provider, true, provider === "google-gemini" ? "unknown" : "authenticated"))
    });

    expect(report).toMatchObject({ overall: "unsafe", exitCode: 2 });
    expect(report.checks.find(check => check.id === "anthropic")).toMatchObject({ status: "unknown", action: null });
  });

  it("fails closed when too many provider diagnostics fail to establish the bootstrap quorum", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => provider === "google-gemini" || provider === "xai"
        ? Promise.reject(new Error("unavailable"))
        : Promise.resolve(providerStatus(provider, true, "authenticated"))
    });

    expect(report).toMatchObject({ overall: "unsafe", exitCode: 2 });
    expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({ status: "unknown", action: null });
  });

  it("fails closed for contradictory provider health and transient detection failures", async () => {
    const contradictory = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "openai" || provider === "xai"
        ? { provider, installed: true, auth: "authenticated", health: "unavailable", recovery: ["retry"] }
        : providerStatus(provider, true, provider === "google-gemini" ? "unknown" : "authenticated"))
    });
    const transientGemini = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "google-gemini" || provider === "xai"
        ? { provider, installed: false, auth: "unknown", health: "unavailable", recovery: ["retry"] }
        : providerStatus(provider, true, "authenticated"))
    });
    const missingGit = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.reject(new Error("probe failed")),
      detectProvider: provider => Promise.resolve(providerStatus(provider, true, provider === "google-gemini" ? "unknown" : "authenticated"))
    });

    expect(contradictory).toMatchObject({ overall: "unsafe", exitCode: 2 });
    expect(transientGemini).toMatchObject({ overall: "unsafe", exitCode: 2 });
    expect(missingGit).toMatchObject({ overall: "unsafe", exitCode: 2 });
});

  it.each([
    ["anthropic", "Install Claude Code: https://code.claude.com/docs/en/installation"],
    ["openai", "Install Codex: npm install -g @openai/codex"]
  ] as const)("keeps required %s version interruptions unsafe without installation guidance", async (provider, installAction) => {
    const transient = await runPrerequisites({
      nodeVersion: "22.1.0",
      loadConfig: () => Promise.resolve(xaiLineup),
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: id => Promise.resolve(id === provider
        ? { provider: id, installed: false, auth: "unknown", recovery: ["retry"] }
        : providerStatus(id, true, "authenticated"))
    });
    const ordinaryMissing = await runPrerequisites({
      nodeVersion: "22.1.0",
      loadConfig: () => Promise.resolve(xaiLineup),
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: id => Promise.resolve(id === provider
        ? { provider: id, installed: false, auth: "unknown", recovery: ["install-provider"] }
        : providerStatus(id, true, "authenticated"))
    });

    expect(transient).toMatchObject({ overall: "unsafe", exitCode: 2 });
    expect(transient.checks.find(check => check.id === provider)).toMatchObject({ status: "unknown", required: true, action: null });
    expect(ordinaryMissing).toMatchObject({ overall: "action-required", exitCode: 1 });
    expect(ordinaryMissing.checks.find(check => check.id === provider)).toMatchObject({ status: "install-required", required: true, action: installAction });
  });
});
