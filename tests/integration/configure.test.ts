import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { runConfigure } from "../../src/application/configure.js";
import { loadProjectConfig, saveProjectConfig } from "../../src/config/store.js";
import type { ProjectConfig } from "../../src/config/schema.js";

const roots: string[] = [];
afterEach(async () => Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))));

describe("configure", () => {
  it("changes selected fields without erasing unrelated policy", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-configure-")); roots.push(root);
    const original: ProjectConfig = { schemaVersion: 1, profile: "standard", roles: { architect: { provider: "anthropic", model: "claude-opus-4-8", availability: "verified" }, auditor: { provider: "openai", model: "gpt-5.5", availability: "verified" }, visionary: { provider: "google-gemini", model: "gemini-3.5-flash", availability: "verified" } }, requireCrossProviderAuditor: true, maxAuditRounds: 1, retention: "none", allowFullCouncil: false };
    await saveProjectConfig(root, original);
    const io = { configure: vi.fn().mockResolvedValue({ profile: "focused" }), confirmSave: vi.fn().mockResolvedValue(true) };
    await runConfigure({ root, io });
    expect(await loadProjectConfig(root)).toEqual({ ...original, profile: "focused" });
  });
});
