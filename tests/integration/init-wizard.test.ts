import { access, mkdtemp, rm, writeFile, mkdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createModelCatalog } from "../../src/catalog/catalog.js";
import { configPath } from "../../src/config/paths.js";
import { loadProjectConfig } from "../../src/config/store.js";
import { ModelProbeDeclinedError, runInit } from "../../src/application/init.js";
import type { ModelCatalog } from "../../src/catalog/types.js";
import { modelChoiceValue, type WizardIO, type WizardModelChoice } from "../../src/ui/wizard.js";

const roots: string[] = [];
const catalog = (): ModelCatalog => createModelCatalog([
  { provider: "anthropic", id: "claude-opus-4-8", displayName: "Claude Opus 4.8", availability: "verified", capabilities: { reasoning: "high" }, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" },
  { provider: "openai", id: "gpt-5.5", displayName: "GPT-5.5", availability: "verified", capabilities: { reasoning: "high" }, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" },
  { provider: "google-gemini", id: "gemini-3.5-flash", displayName: "Gemini 3.5 Flash", availability: "verified", capabilities: { multimodalInput: ["video"] }, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" },
  { provider: "xai", id: "grok-4.3", displayName: "Grok 4.3", availability: "known", capabilities: {}, source: { type: "official-documentation" }, observedAt: "2026-08-12T00:00:00.000Z" }
]);

function scripted(selections: readonly (string | null)[]): WizardIO & { seen: WizardModelChoice[][] } {
  const queue = [...selections];
  const seen: WizardModelChoice[][] = [];
  return {
    seen,
    environmentDetected: () => Promise.resolve(),
    providerHealth: () => Promise.resolve(),
    selectModel: prompt => { seen.push([...prompt.choices]); return Promise.resolve(queue.shift() ?? null); },
    selectProfile: () => Promise.resolve((queue.shift() as "focused" | "standard" | "full-council" | null) ?? null),
    confirmProbe: () => Promise.resolve(queue.shift() === "probe"),
    disclose: () => Promise.resolve(),
    confirmSave: () => Promise.resolve(queue.shift() === "confirm"),
    configure: () => Promise.resolve(null)
  };
}

afterEach(async () => Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))));

describe("initialization wizard", () => {
  it("shows multiple documented versions from every selectable provider", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const io = scripted(["show-all", null]);

    await expect(runInit({ root, io })).rejects.toThrow(/cancelled/i);

    const all = io.seen[1] ?? [];
    expect(io.seen[0]?.[0]?.model).toBe("gpt-5.5");
    for (const provider of ["anthropic", "openai", "google-gemini", "xai"] as const) {
      expect(all.filter(choice => choice.provider === provider).length).toBeGreaterThan(1);
    }
    expect(all.map(choice => choice.model)).toEqual(expect.arrayContaining([
      "claude-sonnet-5",
      "gpt-5.6-sol",
      "gemini-3.7-flash",
      "grok-4.6"
    ]));
  });

  it("shows recommended models first and all compatible models on request", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const io = scripted(["show-all", "anthropic\0claude-opus-4-8", "openai\0gpt-5.5", "google-gemini\0gemini-3.5-flash", "standard", "confirm"]);
    await runInit({ root, io, catalog: catalog() });
    expect(io.seen[0]?.[0]?.recommended).toBe(true);
    expect(io.seen[1]).toHaveLength(4);
    expect(io.seen[1]?.[0]?.recommended).toBe(true);
    expect(await loadProjectConfig(root)).toMatchObject({ profile: "standard" });
  });

  it("fails closed when a potentially billable probe is declined", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const io = scripted(["xai\0grok-4.3", "openai\0gpt-5.5", "google-gemini\0gemini-3.5-flash", "standard", "decline"]);
    const probe = vi.fn();
    await expect(runInit({ root, io, catalog: catalog(), probeAccess: probe })).rejects.toThrow(ModelProbeDeclinedError);
    expect(probe).not.toHaveBeenCalled();
    await expect(access(configPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("returns an actionable typed error when an approved model probe fails", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const io = scripted(["xai\0grok-4.3", "openai\0gpt-5.5", "google-gemini\0gemini-3.5-flash", "standard", "probe"]);

    await expect(runInit({ root, io, catalog: catalog(), probeAccess: vi.fn().mockResolvedValue(false) }))
      .rejects.toMatchObject({
        name: "ModelVerificationError",
        message: "Model access could not be verified for Grok 4.3 (xai). No configuration was saved. Run three-aimigos init again and retry or choose another model."
      });
    await expect(access(configPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("names the local cause when the probe reports why verification failed", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const io = scripted(["xai\0grok-4.3", "openai\0gpt-5.5", "google-gemini\0gemini-3.5-flash", "standard", "probe"]);

    await expect(runInit({ root, io, catalog: catalog(), probeAccess: vi.fn().mockResolvedValue({ verified: false, reason: "authenticate" }) }))
      .rejects.toMatchObject({
        name: "ModelVerificationError",
        message: "Model access could not be verified for Grok 4.3 (xai): the Grok Build (grok) CLI is installed but its sign-in could not be confirmed (run its login once, then retry). No configuration was saved. Run three-aimigos init again and retry or choose another model."
      });
    await expect(access(configPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("leaves no config after cancellation or validation failure", async () => {
    for (const selections of [[null], ["anthropic\0claude-opus-4-8", "anthropic\0claude-opus-4-8", "google-gemini\0gemini-3.5-flash", "standard", "confirm"]] as const) {
      const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
      await expect(runInit({ root, io: scripted(selections), catalog: catalog() })).rejects.toThrow();
      await expect(access(configPath(root))).rejects.toMatchObject({ code: "ENOENT" });
    }
  });

  it("validates the complete policy before requesting or running a probe", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const source = catalog().get("anthropic", "claude-opus-4-8");
    if (source === undefined) throw new Error("Missing test model");
    const known = createModelCatalog(catalog().models.map(model => model.provider === "anthropic" ? { ...model, availability: "known" as const } : model));
    const io = scripted(["anthropic\0claude-opus-4-8", "show-all", "anthropic\0claude-opus-4-8", "google-gemini\0gemini-3.5-flash", "standard"]);
    const confirmProbe = vi.fn().mockResolvedValue(true);
    io.confirmProbe = confirmProbe;
    const probe = vi.fn().mockResolvedValue(true);
    await expect(runInit({ root, io, catalog: known, probeAccess: probe })).rejects.toThrow();
    expect(confirmProbe).not.toHaveBeenCalled();
    expect(probe).not.toHaveBeenCalled();
  });

  it("preserves a config created while save confirmation is pending", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const io = scripted(["anthropic\0claude-opus-4-8", "openai\0gpt-5.5", "google-gemini\0gemini-3.5-flash", "standard"]);
    const competing = { schemaVersion: 1, profile: "focused", roles: { architect: { provider: "anthropic", model: "a", availability: "verified" }, auditor: { provider: "openai", model: "o", availability: "verified" }, visionary: { provider: "google-gemini", model: "g", availability: "verified" } }, requireCrossProviderAuditor: true, maxAuditRounds: 1, retention: "none", allowFullCouncil: false } as const;
    io.confirmSave = async () => { await (await import("../../src/config/store.js")).saveProjectConfig(root, competing); return true; };
    await expect(runInit({ root, io, catalog: catalog() })).rejects.toThrow(/conflict|exists/i);
    expect(await loadProjectConfig(root)).toEqual(competing);
  });

  it("cannot save values mutated during confirmation", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const io = scripted(["anthropic\0claude-opus-4-8", "openai\0gpt-5.5", "google-gemini\0gemini-3.5-flash", "standard"]);
    io.confirmSave = config => { (config.roles.architect as { model: string }).model = "mutated"; return Promise.resolve(true); };
    await expect(runInit({ root, io, catalog: catalog() })).rejects.toThrow();
    await expect(access(configPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("fails closed on hostile truthy consent and retains duplicate model provider identity", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const source = catalog().models[0];
    if (source === undefined) throw new Error("Missing test model");
    const duplicate = createModelCatalog([...catalog().models, { ...source, provider: "xai", availability: "known" as const }]);
    const io = scripted(["show-all", "xai\0claude-opus-4-8", "openai\0gpt-5.5", "google-gemini\0gemini-3.5-flash", "standard"]);
    io.confirmProbe = vi.fn().mockResolvedValue("yes");
    const probe = vi.fn();
    await expect(runInit({ root, io, catalog: duplicate, probeAccess: probe })).rejects.toThrow(ModelProbeDeclinedError);
    expect(probe).not.toHaveBeenCalled();
    expect(modelChoiceValue({ provider: "xai", model: "same" })).not.toBe(modelChoiceValue({ provider: "openai", model: "same" }));
  });

  it("probes and saves the exact provider selected for a duplicate model id", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const source = catalog().get("anthropic", "claude-opus-4-8");
    if (source === undefined) throw new Error("Missing test model");
    const duplicate = createModelCatalog([...catalog().models, { ...source, provider: "xai", availability: "known" as const }]);
    const io = scripted(["show-all", "xai\0claude-opus-4-8", "openai\0gpt-5.5", "google-gemini\0gemini-3.5-flash", "standard", "probe", "confirm"]);
    const probe = vi.fn().mockResolvedValue(true);
    const saved = await runInit({ root, io, catalog: duplicate, probeAccess: probe });
    expect(probe).toHaveBeenCalledWith(expect.objectContaining({ provider: "xai", id: "claude-opus-4-8" }));
    expect(saved.roles.architect).toMatchObject({ provider: "xai", model: "claude-opus-4-8", availability: "verified" });
  });

  it("passes deterministic environment and health data to the wizard", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const io = scripted([null]);
    const environmentDetected = vi.fn().mockResolvedValue(undefined);
    const providerHealth = vi.fn().mockResolvedValue(undefined);
    io.environmentDetected = environmentDetected;
    io.providerHealth = providerHealth;
    const environment = { root, platform: "win32", nodeVersion: "v22.0.0" } as const;
    const health = { providers: [{ provider: "openai", status: "healthy" }] } as const;
    await expect(runInit({ root, io, catalog: catalog(), environment: () => environment, inspectProviderHealth: () => Promise.resolve(health) })).rejects.toThrow(/cancelled/i);
    expect(environmentDetected).toHaveBeenCalledWith(environment);
    expect(providerHealth).toHaveBeenCalledWith(health);
  });

  it("refuses valid or malformed existing configuration without mutation", async () => {
    const valid = JSON.stringify({ schemaVersion: 1, profile: "standard", roles: { architect: { provider: "anthropic", model: "a", availability: "verified" }, auditor: { provider: "openai", model: "o", availability: "verified" }, visionary: { provider: "google-gemini", model: "g", availability: "verified" } }, requireCrossProviderAuditor: true, maxAuditRounds: 2, retention: "summary", allowFullCouncil: true });
    for (const contents of [valid, '{not-json']) {
      const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
      await mkdir(join(root, ".three-aimigos"));
      await writeFile(configPath(root), contents);
      await expect(runInit({ root, io: scripted([null]), catalog: catalog() })).rejects.toThrow("Project is already initialized. Run three-aimigos configure to change its configuration.");
      expect(await readFile(configPath(root), "utf8")).toBe(contents);
    }
  });
});
