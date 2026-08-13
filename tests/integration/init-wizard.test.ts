import { access, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createModelCatalog } from "../../src/catalog/catalog.js";
import { configPath } from "../../src/config/paths.js";
import { loadProjectConfig } from "../../src/config/store.js";
import { runInit } from "../../src/application/init.js";
import type { ModelCatalog } from "../../src/catalog/types.js";
import type { WizardIO, WizardModelChoice } from "../../src/ui/wizard.js";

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
  it("shows recommended models first and all compatible models on request", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const io = scripted(["show-all", "claude-opus-4-8", "gpt-5.5", "gemini-3.5-flash", "standard", "confirm"]);
    await runInit({ root, io, catalog: catalog() });
    expect(io.seen[0]?.[0]?.recommended).toBe(true);
    expect(io.seen[1]).toHaveLength(4);
    expect(io.seen[1]?.[0]?.recommended).toBe(true);
    expect(await loadProjectConfig(root)).toMatchObject({ profile: "standard" });
  });

  it("fails closed when a potentially billable probe is declined", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
    const io = scripted(["grok-4.3", "decline"]);
    const probe = vi.fn();
    await expect(runInit({ root, io, catalog: catalog(), probeAccess: probe })).rejects.toThrow(/not verified/i);
    expect(probe).not.toHaveBeenCalled();
    await expect(access(configPath(root))).rejects.toMatchObject({ code: "ENOENT" });
  });

  it("leaves no config after cancellation or validation failure", async () => {
    for (const selections of [[null], ["claude-opus-4-8", "claude-opus-4-8", "gemini-3.5-flash", "standard", "confirm"]] as const) {
      const root = await mkdtemp(join(tmpdir(), "aimigos-init-")); roots.push(root);
      await expect(runInit({ root, io: scripted(selections), catalog: catalog() })).rejects.toThrow();
      await expect(access(configPath(root))).rejects.toMatchObject({ code: "ENOENT" });
    }
  });
});
