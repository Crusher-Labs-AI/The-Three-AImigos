import { describe, expect, it } from "vitest";

import { runPrerequisites } from "../../src/application/prerequisites.js";

const providerStatus = (provider: "anthropic" | "openai" | "google-gemini" | "xai", installed: boolean, auth: "authenticated" | "unauthenticated" | "unknown") => ({
  provider,
  installed,
  auth,
  recovery: installed ? auth === "authenticated" ? [] : ["authenticate"] : ["install-provider"]
});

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

    expect(report).toMatchObject({ command: "prerequisites", overall: "ready", exitCode: 0 });
    expect(report.checks.find(check => check.id === "google-gemini")).toMatchObject({ status: "verification-required", required: true });
    expect(report.checks.find(check => check.id === "xai")).toMatchObject({ status: "install-required", required: false });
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
      detectProvider: provider => Promise.resolve(provider === "anthropic"
        ? { provider, installed: "yes", auth: "authenticated", recovery: [] }
        : providerStatus(provider, true, provider === "google-gemini" ? "unknown" : "authenticated"))
    });

    expect(report).toMatchObject({ overall: "unsafe", exitCode: 2 });
    expect(report.checks.find(check => check.id === "anthropic")).toMatchObject({ status: "unknown", action: null });
  });

  it("fails closed when Gemini detection throws", async () => {
    const report = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => provider === "google-gemini"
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
      detectProvider: provider => Promise.resolve(provider === "openai"
        ? { provider, installed: true, auth: "authenticated", health: "unavailable", recovery: ["retry"] }
        : providerStatus(provider, true, provider === "google-gemini" ? "unknown" : "authenticated"))
    });
    const transientGemini = await runPrerequisites({
      nodeVersion: "22.1.0",
      gitInstalled: () => Promise.resolve("installed"),
      detectProvider: provider => Promise.resolve(provider === "google-gemini"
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
});
