import { mkdtemp, readFile, readdir, rm, stat, writeFile } from "node:fs/promises";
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
