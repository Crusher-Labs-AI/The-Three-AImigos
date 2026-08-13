import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runConfigure } from "../../src/application/configure.js";
import { loadProjectConfig, saveProjectConfig } from "../../src/config/store.js";
import type { ProjectConfig } from "../../src/config/schema.js";
import { createModelCatalog } from "../../src/catalog/catalog.js";
import { createPromptWizardIO } from "../../src/ui/wizard.js";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))));

describe("configure", () => {
  it("changes selected fields without erasing unrelated policy", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-configure-")); roots.push(root);
    const original: ProjectConfig = { schemaVersion: 1, profile: "standard", roles: { architect: { provider: "anthropic", model: "claude-opus-4-8", availability: "verified" }, auditor: { provider: "openai", model: "gpt-5.5", availability: "verified" }, visionary: { provider: "google-gemini", model: "gemini-3.5-flash", availability: "verified" } }, requireCrossProviderAuditor: true, maxAuditRounds: 1, retention: "none", allowFullCouncil: false };
    await saveProjectConfig(root, original);
    const io = { configure: vi.fn().mockResolvedValue({ profile: "focused" }), confirmProbe: vi.fn(), confirmSave: vi.fn().mockResolvedValue(true) };
    await runConfigure({ root, io });
    expect(await loadProjectConfig(root)).toEqual({ ...original, profile: "focused" });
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
});
