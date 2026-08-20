import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runConfigure } from "../../src/application/configure.js";
import { loadProjectConfig, saveProjectConfig } from "../../src/config/store.js";
import type { ProjectConfig } from "../../src/config/schema.js";
import { createModelCatalog } from "../../src/catalog/catalog.js";
import { createPromptWizardIO } from "../../src/ui/wizard.js";
import { createDefaultCliServices, runCli } from "../../src/cli.js";
import { ModelProbeDeclinedError, ModelVerificationError } from "../../src/application/init.js";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))));

describe("configure", () => {
  it("directs an uninitialized project to init", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-configure-")); roots.push(root);
    const output: string[] = [];
    const errors: string[] = [];
    const services = createDefaultCliServices(root, {}, value => output.push(value));

    await expect(runCli(["configure"], {
      services,
      writeOut: value => output.push(value),
      writeErr: value => errors.push(value)
    })).resolves.toBe(2);

    expect(output).toEqual([]);
    expect(errors.join("")).toBe("Error: Project is not initialized. Run three-aimigos init first.\n");
  });

  it("reports the selected model for an approved probe failure without exposing provider internals", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-configure-")); roots.push(root);
    const output: string[] = [];
    const errors: string[] = [];
    const services = {
      ...createDefaultCliServices(root, {}, value => output.push(value)),
      init: () => Promise.reject(new ModelVerificationError({ provider: "anthropic", id: "claude-fable-5", displayName: "Claude Fable 5" }))
    };

    await expect(runCli(["init"], {
      services,
      writeOut: value => output.push(value),
      writeErr: value => errors.push(value)
    })).resolves.toBe(2);

    expect(output).toEqual([]);
    expect(errors.join("")).toBe("Error: Model access could not be verified for Claude Fable 5 (anthropic). No configuration was saved. Run three-aimigos init again and retry or choose another model.\n");
  });

  // Regression: `configure` raised untyped errors for both a declined probe and an unverifiable
  // model, so the CLI could not render either one and printed "Error: command failed" with no
  // indication of which model failed or why. Selecting a model whose provider CLI is absent --
  // xAI here -- reproduced it exactly.
  it.each([
    ["an unverifiable model", () => Promise.reject(new ModelVerificationError({ provider: "xai", id: "grok-4.6", displayName: "Grok 4.6" }, "configure")),
      "Error: Model access could not be verified for Grok 4.6 (xai). No configuration change was saved. Run three-aimigos configure again and retry or choose another model.\n"],
    ["a declined probe", () => Promise.reject(new ModelProbeDeclinedError({ provider: "xai", id: "grok-4.6", displayName: "Grok 4.6" }, "configure")),
      "Error: Access verification for Grok 4.6 (xai) was declined. No configuration change was saved. Run three-aimigos configure again and retry or choose another model.\n"]
  ])("reports %s from configure instead of a generic command failure", async (_label, configure, expected) => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-configure-")); roots.push(root);
    const output: string[] = [];
    const errors: string[] = [];
    const services = { ...createDefaultCliServices(root, {}, value => output.push(value)), configure };

    await expect(runCli(["configure"], {
      services,
      writeOut: value => output.push(value),
      writeErr: value => errors.push(value)
    })).resolves.toBe(2);

    expect(errors.join("")).toBe(expected);
    expect(errors.join("")).not.toContain("command failed");
    expect(output).toEqual([]);
  });

  it("changes selected fields without erasing unrelated policy", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-configure-")); roots.push(root);
    const original: ProjectConfig = { schemaVersion: 1, profile: "standard", roles: { architect: { provider: "anthropic", model: "claude-opus-4-8", availability: "verified" }, auditor: { provider: "openai", model: "gpt-5.5", availability: "verified" }, visionary: { provider: "google-gemini", model: "gemini-3.5-flash", availability: "verified" } }, requireCrossProviderAuditor: true, maxAuditRounds: 1, retention: "none", allowFullCouncil: false };
    await saveProjectConfig(root, original);
    const io = { configure: vi.fn().mockResolvedValue({ profile: "focused" }), confirmProbe: vi.fn(), confirmSave: vi.fn().mockResolvedValue(true) };
    await runConfigure({ root, io });
    expect(await loadProjectConfig(root)).toEqual({ ...original, profile: "focused" });
  });

  // Drives runConfigure itself rather than the CLI boundary, so the typed errors are proven to
  // originate in the configure flow instead of only being rendered once raised. Mirrors the
  // reported case: a Visionary model whose provider CLI is absent, which reaches the probe as a
  // "known" model and then fails verification.
  const unverifiableSetup = async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-configure-")); roots.push(root);
    const original: ProjectConfig = {
      schemaVersion: 1, profile: "standard",
      roles: {
        architect: { provider: "openai", model: "gpt-5.6-sol", availability: "verified" },
        auditor: { provider: "anthropic", model: "claude-fable-5", availability: "verified" },
        visionary: { provider: "google-gemini", model: "gemini-3.5-flash", availability: "verified" }
      },
      requireCrossProviderAuditor: true, maxAuditRounds: 2, retention: "summary", allowFullCouncil: true
    };
    await saveProjectConfig(root, original);
    const catalog = createModelCatalog([
      { provider: "openai", id: "gpt-5.6-sol", displayName: "GPT-5.6 Sol", availability: "verified", capabilities: {}, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" },
      { provider: "anthropic", id: "claude-fable-5", displayName: "Claude Fable 5", availability: "verified", capabilities: {}, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" },
      { provider: "google-gemini", id: "gemini-3.5-flash", displayName: "Gemini 3.5 Flash", availability: "verified", capabilities: {}, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" },
      // Unverified, so it must pass through the probe gate before it can be saved.
      { provider: "xai", id: "grok-4.6", displayName: "Grok 4.6", availability: "known", capabilities: {}, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" }
    ]);
    const changes = { roles: { visionary: { provider: "xai", model: "grok-4.6", availability: "known" } } };
    return { root, original, catalog, changes };
  };

  // Regression: an unverifiable model reported only "could not be verified" while the adapter
  // had already computed the local cause (CLI missing from PATH, CLI not signed in, model not
  // exposed, unsupported surface, incomplete probe). A fresh Grok Build install failed exactly
  // this way, and the missing sentence turned a ten-second local fix into a debugging session.
  it.each([
    ["install-provider", "the Grok Build (grok) CLI was not found on this terminal's PATH or did not respond (install it, or open a new terminal so PATH changes apply)"],
    ["authenticate", "the Grok Build (grok) CLI is installed but its sign-in could not be confirmed (run its login once, then retry)"],
    ["choose-model", "this model is not available through the Grok Build (grok) CLI"],
    ["continue-without-role", "the installed Grok Build (grok) CLI does not support the required non-interactive command surface"],
    ["retry", "the model probe did not return the expected verification response"]
  ] as const)("names the %s cause when a configure probe fails", async (reason, expected) => {
    const { root, original, catalog, changes } = await unverifiableSetup();
    const io = { configure: vi.fn().mockResolvedValue(changes), confirmProbe: vi.fn().mockResolvedValue(true), confirmSave: vi.fn().mockResolvedValue(true) };
    const probeAccess = vi.fn().mockResolvedValue({ verified: false, reason });

    await expect(runConfigure({ root, io, catalog, probeAccess }))
      .rejects.toThrow(`Model access could not be verified for Grok 4.6 (xai): ${expected}. No configuration change was saved. Run three-aimigos configure again and retry or choose another model.`);
    expect(io.confirmSave).not.toHaveBeenCalled();
    expect(await loadProjectConfig(root)).toEqual(original);
  });

  it.each([
    ["a hostile truthy verified flag", { verified: "yes", reason: "authenticate" }],
    ["an unknown reason", { verified: false, reason: "become-verified" }],
    ["a non-object result", "verified"],
    ["verification inherited through the prototype chain", Object.create({ verified: true })],
    ["an accessor-backed verified flag", Object.defineProperty({}, "verified", { get: () => true, enumerable: true })]
  ])("fails closed on %s without inventing a cause", async (_label, probeResult) => {
    const { root, original, catalog, changes } = await unverifiableSetup();
    const io = { configure: vi.fn().mockResolvedValue(changes), confirmProbe: vi.fn().mockResolvedValue(true), confirmSave: vi.fn().mockResolvedValue(true) };
    const probeAccess = vi.fn().mockResolvedValue(probeResult);

    await expect(runConfigure({ root, io, catalog, probeAccess }))
      .rejects.toThrow("Model access could not be verified for Grok 4.6 (xai). No configuration change was saved. Run three-aimigos configure again and retry or choose another model.");
    expect(await loadProjectConfig(root)).toEqual(original);
  });

  it("accepts an object result whose verified flag is literally true", async () => {
    const { root, catalog, changes } = await unverifiableSetup();
    const io = { configure: vi.fn().mockResolvedValue(changes), confirmProbe: vi.fn().mockResolvedValue(true), confirmSave: vi.fn().mockResolvedValue(true) };
    const probeAccess = vi.fn().mockResolvedValue({ verified: true });

    await runConfigure({ root, io, catalog, probeAccess });
    expect((await loadProjectConfig(root)).roles.visionary).toEqual({ provider: "xai", model: "grok-4.6", availability: "verified" });
  });

  it("raises a typed verification error when an approved configure probe fails", async () => {
    const { root, original, catalog, changes } = await unverifiableSetup();
    const io = { configure: vi.fn().mockResolvedValue(changes), confirmProbe: vi.fn().mockResolvedValue(true), confirmSave: vi.fn().mockResolvedValue(true) };
    const probeAccess = vi.fn().mockResolvedValue(false);

    await expect(runConfigure({ root, io, catalog, probeAccess })).rejects.toThrow(ModelVerificationError);
    await expect(runConfigure({ root, io, catalog, probeAccess }))
      .rejects.toThrow("Model access could not be verified for Grok 4.6 (xai). No configuration change was saved. Run three-aimigos configure again and retry or choose another model.");

    expect(probeAccess).toHaveBeenCalled();
    expect(io.confirmSave).not.toHaveBeenCalled();
    expect(await loadProjectConfig(root)).toEqual(original);
  });

  it("raises a typed declined error and never probes when configure consent is withheld", async () => {
    const { root, original, catalog, changes } = await unverifiableSetup();
    // A non-literal truthy value must not count as approval.
    const io = { configure: vi.fn().mockResolvedValue(changes), confirmProbe: vi.fn().mockResolvedValue("yes"), confirmSave: vi.fn().mockResolvedValue(true) };
    const probeAccess = vi.fn();

    await expect(runConfigure({ root, io, catalog, probeAccess })).rejects.toThrow(ModelProbeDeclinedError);
    expect(probeAccess).not.toHaveBeenCalled();
    expect(io.confirmSave).not.toHaveBeenCalled();
    expect(await loadProjectConfig(root)).toEqual(original);
  });

  it("requires literal save consent and validates provider-qualified role changes", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-configure-")); roots.push(root);
    const original: ProjectConfig = { schemaVersion: 1, profile: "standard", roles: { architect: { provider: "anthropic", model: "same", availability: "verified" }, auditor: { provider: "openai", model: "same", availability: "verified" }, visionary: { provider: "google-gemini", model: "gemini", availability: "verified" } }, requireCrossProviderAuditor: true, maxAuditRounds: 1, retention: "none", allowFullCouncil: false };
    await saveProjectConfig(root, original);
    const catalog = createModelCatalog([
      { provider: "anthropic", id: "same", displayName: "Same A", availability: "verified", capabilities: {}, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" },
      { provider: "xai", id: "same", displayName: "Same X", availability: "verified", capabilities: {}, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" },
      { provider: "openai", id: "same", displayName: "Same O", availability: "verified", capabilities: {}, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" },
      { provider: "google-gemini", id: "gemini", displayName: "Gemini", availability: "verified", capabilities: {}, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" }
    ]);
    const io = { configure: vi.fn().mockResolvedValue({ roles: { architect: { provider: "xai", model: "same", availability: "verified" } } }), confirmSave: vi.fn().mockResolvedValue("yes") };
    await expect(runConfigure({ root, io: io as never, catalog })).rejects.toThrow(/cancelled/i);
    expect(await loadProjectConfig(root)).toEqual(original);
  });

  it("routes environment, health, and detailed disclosure through injected output", async () => {
    const output: string[] = [];
    const io = createPromptWizardIO(value => output.push(value));
    await io.environmentDetected({ root: "C:\\work", platform: "win32", nodeVersion: "v22" });
    await io.providerHealth({ providers: [{ provider: "openai", status: "healthy" }] });
    await io.disclose({ schemaVersion: 1, profile: "standard", roles: { architect: { provider: "anthropic", model: "a", availability: "known" }, auditor: { provider: "openai", model: "o", availability: "verified" }, visionary: { provider: "google-gemini", model: "g", availability: "known" } }, requireCrossProviderAuditor: true, maxAuditRounds: 2, retention: "summary", allowFullCouncil: true });
    expect(output.join("\n")).toContain("C:\\work");
    expect(output.join("\n")).toContain("openai: healthy");
    expect(output.join("\n")).toContain("architect: anthropic / a / known");
    expect(output.join("\n")).toContain("may incur provider charges");
  });

  it("preserves a concurrent update made during confirmation", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-configure-")); roots.push(root);
    const original: ProjectConfig = { schemaVersion: 1, profile: "standard", roles: { architect: { provider: "anthropic", model: "a", availability: "verified" }, auditor: { provider: "openai", model: "o", availability: "verified" }, visionary: { provider: "google-gemini", model: "g", availability: "verified" } }, requireCrossProviderAuditor: true, maxAuditRounds: 2, retention: "summary", allowFullCouncil: true };
    await saveProjectConfig(root, original);
    const competing = { ...original, retention: "none" as const };
    const io = { configure: vi.fn().mockResolvedValue({ profile: "focused" }), confirmProbe: vi.fn(), confirmSave: async () => { await saveProjectConfig(root, competing); return true; } };
    await expect(runConfigure({ root, io })).rejects.toThrow(/conflict|changed/i);
    expect(await loadProjectConfig(root)).toEqual(competing);
  });

  it("normalizes frozen role changes without mutating wizard-owned values", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-configure-")); roots.push(root);
    const original: ProjectConfig = { schemaVersion: 1, profile: "standard", roles: { architect: { provider: "anthropic", model: "a", availability: "verified" }, auditor: { provider: "openai", model: "o", availability: "verified" }, visionary: { provider: "google-gemini", model: "g", availability: "verified" } }, requireCrossProviderAuditor: true, maxAuditRounds: 2, retention: "summary", allowFullCouncil: true };
    await saveProjectConfig(root, original);
    const assignment = Object.freeze({ provider: "xai" as const, model: "grok", availability: "known" as const });
    const changes = Object.freeze({ roles: Object.freeze({ visionary: assignment }) });
    const catalog = createModelCatalog([{ provider: "xai", id: "grok", displayName: "Grok", availability: "known", capabilities: {}, source: { type: "official-documentation" }, observedAt: "2026-08-12T00:00:00.000Z" }]);
    const io = { configure: vi.fn().mockResolvedValue(changes), confirmProbe: vi.fn().mockResolvedValue(true), confirmSave: vi.fn().mockResolvedValue(true) };
    const result = await runConfigure({ root, io, catalog, probeAccess: vi.fn().mockResolvedValue(true) });
    expect(result.roles.visionary).toEqual({ provider: "xai", model: "grok", availability: "verified" });
    expect(assignment.availability).toBe("known");
  });
});
