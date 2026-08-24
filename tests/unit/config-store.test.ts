import { mkdir, mkdtemp, readFile, readdir, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  ProjectConfigSchema,
  type MachineState
} from "../../src/config/schema.js";
import { configDirectory, configPath, statePath } from "../../src/config/paths.js";
import {
  createConfigStore,
  loadProjectConfig,
  saveMachineState,
  saveProjectConfig,
  type ProjectConfigLockAcquirer,
  type WindowsCommandRunner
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

  it("rejects the removed Antigravity provider from project configuration", () => {
    expect(() => ProjectConfigSchema.parse({
      ...validConfig,
      roles: {
        ...validConfig.roles,
        visionary: { provider: "google-antigravity", model: "antigravity", availability: "known" }
      }
    })).toThrow();
  });

  it("writes project config atomically without secrets", async () => {
    const untrustedConfig = { ...validConfig, apiKey: "must-not-be-stored" };

    await saveProjectConfig(root, untrustedConfig);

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

  it("preserves a competing config created immediately before initialization publishes", async () => {
    const competing = { ...validConfig, profile: "focused" as const };
    const store = createConfigStore({
      beforeProjectConfigCommit: async (operation) => {
        if (operation === "create") {
          await writeFile(configPath(root), `${JSON.stringify(competing, null, 2)}\n`, { flag: "wx" });
        }
      }
    });

    await expect(store.createProjectConfig(root, validConfig)).rejects.toThrow("Configuration conflict");
    await expect(store.loadProjectConfig(root)).resolves.toEqual(competing);
    await expect(readdir(configDirectory(root))).resolves.toEqual(["config.json"]);
  });

  it("coordinates save with an update so neither committed write is silently lost", async () => {
    let releaseUpdate!: () => void;
    const updateBlocked = new Promise<void>((resolve) => { releaseUpdate = resolve; });
    let signalEntered!: () => void;
    const updateEntered = new Promise<void>((resolve) => { signalEntered = resolve; });
    const updated = { ...validConfig, profile: "focused" as const };
    const competing = { ...validConfig, profile: "full-council" as const };
    const store = createConfigStore({
      beforeProjectConfigCommit: async (operation) => {
        if (operation === "update") {
          signalEntered();
          await updateBlocked;
        }
      }
    });
    await store.saveProjectConfig(root, validConfig);

    const update = store.updateProjectConfigIfUnchanged(root, validConfig, updated);
    await updateEntered;
    await expect(store.saveProjectConfig(root, competing)).rejects.toThrow("Configuration conflict");
    releaseUpdate();
    await update;

    await expect(store.loadProjectConfig(root)).resolves.toEqual(updated);
    await expect(readdir(configDirectory(root))).resolves.toEqual(["config.json"]);
  });

  it("publishes lock ownership atomically as a directory without partial metadata", async () => {
    let observed = false;
    const store = createConfigStore({
      beforeProjectConfigCommit: async () => {
        const lockPath = `${configPath(root)}.lock`;
        expect((await stat(lockPath)).isDirectory()).toBe(true);
        await expect(readdir(lockPath)).resolves.toEqual([]);
        observed = true;
      }
    });

    await store.saveProjectConfig(root, validConfig);

    expect(observed).toBe(true);
    await expect(readdir(configDirectory(root))).resolves.toEqual(["config.json"]);
  });

  it("recovers a stale lease through proper-lockfile", async () => {
    await mkdir(configDirectory(root), { recursive: true });
    const lockPath = `${configPath(root)}.lock`;
    await mkdir(lockPath);
    const stale = new Date(Date.now() - 10_000);
    await utimes(lockPath, stale, stale);
    const store = createConfigStore({ lockStaleMs: 2_000 });

    await store.saveProjectConfig(root, validConfig);

    await expect(store.loadProjectConfig(root)).resolves.toEqual(validConfig);
    await expect(readdir(configDirectory(root))).resolves.toEqual(["config.json"]);
  });

  it("does not delete a replacement lock owner during delayed release", async () => {
    const replacementMarker = "new-owner";
    const store = createConfigStore({
      beforeProjectConfigCommit: async () => {
        const lockPath = `${configPath(root)}.lock`;
        await rm(lockPath, { recursive: true });
        await mkdir(lockPath);
        await writeFile(join(lockPath, replacementMarker), "owned");
      }
    });

    await expect(store.saveProjectConfig(root, validConfig)).rejects.toThrow("Configuration conflict");
    await expect(readFile(join(`${configPath(root)}.lock`, replacementMarker), "utf8")).resolves.toBe("owned");
  });

  it("keeps the canonical config valid when update fails immediately before replacement", async () => {
    await saveProjectConfig(root, validConfig);
    const store = createConfigStore({
      beforeAtomicProjectConfigReplace: (operation) => operation === "update"
        ? Promise.reject(new Error("simulated crash"))
        : Promise.resolve()
    });

    await expect(store.updateProjectConfigIfUnchanged(
      root,
      validConfig,
      { ...validConfig, profile: "focused" }
    )).rejects.toThrow("simulated crash");

    await expect(store.loadProjectConfig(root)).resolves.toEqual(validConfig);
    await expect(readdir(configDirectory(root))).resolves.toEqual(["config.json"]);
  });

  it("detects replacement identity from a coherent open-handle snapshot", async () => {
    await saveProjectConfig(root, validConfig);
    const displaced = `${configPath(root)}.displaced`;
    const competing = { ...validConfig, profile: "full-council" as const };
    const store = createConfigStore({
      beforeProjectConfigCommit: async (operation) => {
        if (operation === "update") {
          await rename(configPath(root), displaced);
          await writeFile(configPath(root), `${JSON.stringify(competing, null, 2)}\n`);
        }
      }
    });

    await expect(store.updateProjectConfigIfUnchanged(
      root,
      validConfig,
      { ...validConfig, profile: "focused" }
    )).rejects.toThrow("Configuration conflict");
    await expect(store.loadProjectConfig(root)).resolves.toEqual(competing);
    await expect(readFile(displaced, "utf8")).resolves.toContain("standard");
  });

  it("routes create, save, and update through the injected project lock", async () => {
    const acquired: string[] = [];
    const acquireProjectConfigLock: ProjectConfigLockAcquirer = (path) => {
      acquired.push(path);
      return Promise.resolve({ assertOwned: () => Promise.resolve(), release: () => Promise.resolve() });
    };
    const store = createConfigStore({ acquireProjectConfigLock });
    const createRoot = join(root, "create");
    const saveRoot = join(root, "save");
    const updateRoot = join(root, "update");
    await mkdir(configDirectory(updateRoot), { recursive: true });
    await writeFile(configPath(updateRoot), `${JSON.stringify(validConfig, null, 2)}\n`);

    await store.createProjectConfig(createRoot, validConfig);
    await store.saveProjectConfig(saveRoot, validConfig);
    await store.updateProjectConfigIfUnchanged(
      updateRoot,
      validConfig,
      { ...validConfig, profile: "focused" }
    );

    expect(acquired).toEqual([
      configPath(createRoot),
      configPath(saveRoot),
      configPath(updateRoot)
    ]);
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

  it("restricts the Windows temporary config file before writing content", async () => {
    const commands: Array<{ command: string; arguments: readonly string[] }> = [];
    const runWindowsCommand: WindowsCommandRunner = async (command, arguments_) => {
      commands.push({ command, arguments: arguments_ });

      if (command === "whoami") {
        return { exitCode: 0, stdout: "CONTOSO\\Ava" };
      }

      const [temporaryPath] = arguments_;
      if (temporaryPath === undefined) {
        throw new Error("Missing temporary file path");
      }

      await expect(readFile(temporaryPath, "utf8")).resolves.toBe("");
      return { exitCode: 0, stdout: "" };
    };
    const store = createConfigStore({ platform: "win32", runWindowsCommand });

    await store.saveProjectConfig(root, validConfig);

    expect(commands).toHaveLength(2);
    expect(commands[0]).toEqual({ command: "whoami", arguments: [] });
    expect(commands[1]).toEqual({
      command: "icacls",
      arguments: [
        expect.stringMatching(/\.config\.json\.[^\\]+\.tmp$/),
        "/inheritance:r",
        "/grant:r",
        "CONTOSO\\Ava:(F)"
      ]
    });
    await expect(readFile(configPath(root), "utf8")).resolves.toContain("gpt-a");
  });

  it.each([
    ["identity lookup", [{ exitCode: 1, stdout: "" }]],
    ["ACL application", [{ exitCode: 0, stdout: "CONTOSO\\Ava" }, { exitCode: 1, stdout: "" }]]
  ])("keeps the valid config when Windows %s fails", async (_failure, results) => {
    await saveProjectConfig(root, validConfig);
    const savedConfig = await readFile(configPath(root), "utf8");
    const commands: Array<{ command: string; arguments: readonly string[] }> = [];
    const runWindowsCommand: WindowsCommandRunner = (command, arguments_) => {
      commands.push({ command, arguments: arguments_ });
      const result = results.shift();

      if (result === undefined) {
        throw new Error("Unexpected Windows command");
      }

      return Promise.resolve(result);
    };
    const store = createConfigStore({ platform: "win32", runWindowsCommand });

    await expect(store.saveProjectConfig(root, validConfig)).rejects.toThrow(
      /Unable to protect Windows configuration file/
    );

    await expect(readFile(configPath(root), "utf8")).resolves.toBe(savedConfig);
    await expect(readdir(configDirectory(root))).resolves.toEqual(["config.json"]);
    expect(commands.map(({ command }) => command)).toEqual(
      _failure === "identity lookup" ? ["whoami"] : ["whoami", "icacls"]
    );
  });
});
