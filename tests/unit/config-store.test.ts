import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ProjectConfigSchema,
  type MachineState,
  type ProjectConfig
} from "../../src/config/schema.js";
import { configPath, statePath } from "../../src/config/paths.js";
import {
  loadProjectConfig,
  saveMachineState,
  saveProjectConfig
} from "../../src/config/store.js";

const validConfig = {
  schemaVersion: 1,
  profile: "standard",
  roles: {
    architect: { provider: "openai", model: "gpt-a", availability: "verified" },
    auditor: { provider: "anthropic", model: "claude-a", availability: "verified" },
    visionary: { provider: "google-gemini", model: "gemini-a", availability: "known" }
  },
  requireCrossProviderAuditor: true,
  maxAuditRounds: 2,
  retention: "summary",
  allowFullCouncil: true
} as const;

async function expectPrivateFile(path: string): Promise<void> {
  if (process.platform !== "win32") {
    expect((await stat(path)).mode & 0o777).toBe(0o600);
  }
}

describe("project configuration", () => {
  let root: string;

  beforeEach(async () => {
    root = await mkdtemp(join(tmpdir(), "three-aimigos-config-"));
  });

  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("rejects a same-provider Auditor under the default policy", () => {
    expect(() => ProjectConfigSchema.parse({
      schemaVersion: 1,
      profile: "standard",
      roles: {
        architect: { provider: "openai", model: "gpt-a", availability: "verified" },
        auditor: { provider: "openai", model: "gpt-b", availability: "verified" },
        visionary: { provider: "google-gemini", model: "gemini-a", availability: "verified" }
      },
      requireCrossProviderAuditor: true,
      maxAuditRounds: 2,
      retention: "summary",
      allowFullCouncil: true
    })).toThrow(/different provider/i);
  });

  it("writes project config atomically without secrets", async () => {
    const untrustedConfig = { ...validConfig, apiKey: "must-not-be-stored" };

    await saveProjectConfig(root, untrustedConfig as ProjectConfig);

    expect(await loadProjectConfig(root)).toEqual(validConfig);
    expect(await readFile(configPath(root), "utf8")).not.toMatch(/api.?key|token|cookie/i);
    await expectPrivateFile(configPath(root));
  });

  it("keeps the existing config when validation fails", async () => {
    await saveProjectConfig(root, validConfig);
    const savedConfig = await readFile(configPath(root), "utf8");

    await expect(saveProjectConfig(root, {
      ...validConfig,
      roles: { ...validConfig.roles, auditor: { ...validConfig.roles.auditor, provider: "openai" } }
    })).rejects.toThrow(/different provider/i);

    await expect(readFile(configPath(root), "utf8")).resolves.toBe(savedConfig);
  });

  it("refuses a future project config schema version", async () => {
    await saveProjectConfig(root, validConfig);
    await writeFile(configPath(root), JSON.stringify({ ...validConfig, schemaVersion: 2 }));

    await expect(loadProjectConfig(root)).rejects.toThrow(/schemaVersion/i);
  });

  it("stores machine state outside the portable config", async () => {
    const state = {
      schemaVersion: 1,
      providers: {
        openai: {
          authentication: "verified",
          models: [{ id: "gpt-a", availability: "verified", checkedAt: "2026-08-12T00:00:00.000Z" }]
        }
      },
      compatibilityNotes: ["Node 22 detected"]
    } satisfies MachineState;

    await saveMachineState(root, state);

    expect(JSON.parse(await readFile(statePath(root), "utf8"))).toEqual(state);
    await expectPrivateFile(statePath(root));
  });
});
