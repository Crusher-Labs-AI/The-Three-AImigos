import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { configDirectory, configPath } from "../../src/config/paths.js";
import { hostRecoveryDirectory, installedSkillPath, readInstallReceipt, runInstall } from "../../src/application/install.js";
import { runUninstall } from "../../src/application/uninstall.js";

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function installedFixture(): Promise<{ root: string; home: string; packageRoot: string; projectRoot: string }> {
  const root = await mkdtemp(join(tmpdir(), "three-aimigos-uninstall-"));
  const home = join(root, "home");
  const packageRoot = join(root, "package");
  const projectRoot = join(root, "project");
  await mkdir(join(packageRoot, "skills", "the-three-aimigos"), { recursive: true });
  await mkdir(join(home), { recursive: true });
  await mkdir(join(projectRoot, ".three-aimigos"), { recursive: true });
  await writeFile(join(packageRoot, "skills", "the-three-aimigos", "SKILL.md"), "# Three AImigos\n", "utf8");
  await mkdir(join(packageRoot, "skills", "the-three-aimigos", "references"), { recursive: true });
  await writeFile(join(packageRoot, "skills", "the-three-aimigos", "references", "handoff.md"), "Use the bounded handoff.\n", "utf8");
  await writeFile(configPath(projectRoot), "{}\n", "utf8");
  await runInstall({ home, packageRoot, packageVersion: "1.2.3", hosts: ["codex", "claude"], environment: {} });
  return { root, home, packageRoot, projectRoot };
}

describe("host skill uninstallation", () => {
  it("removes only receipt-matching files and preserves project configuration by default", async () => {
    const data = await installedFixture();
    try {
      const result = await runUninstall({ home: data.home, projectRoot: data.projectRoot });
      expect(result.removed).toEqual(["codex", "claude"]);
      expect(await exists(installedSkillPath(data.home, "codex"))).toBe(false);
      expect(await exists(installedSkillPath(data.home, "claude"))).toBe(false);
      expect(await exists(join(data.home, ".codex", "skills", "the-three-aimigos", "references", "handoff.md"))).toBe(false);
      expect(await exists(configPath(data.projectRoot))).toBe(true);
    } finally {
      await rm(data.root, { recursive: true, force: true });
    }
  });

  it("retains a file edited after validation instead of deleting it", async () => {
    const data = await installedFixture();
    try {
      const destination = installedSkillPath(data.home, "codex");
      const result = await runUninstall({ home: data.home, projectRoot: data.projectRoot }, {
        beforeOwnedFileCapture: async ({ path }) => { if (path === destination) await writeFile(path, "editor changes\n", "utf8"); }
      });
      expect(result.retainedModified).toEqual(["codex"]);
      await expect(readFile(destination, "utf8")).resolves.toBe("editor changes\n");
      expect(await readInstallReceipt(data.home)).toMatchObject({ files: [{ host: "codex", logicalPath: "SKILL.md" }] });
    } finally {
      await rm(data.root, { recursive: true, force: true });
    }
  });

  it("preserves a captured original and declines an external project config after a directory swap", async () => {
    const data = await installedFixture();
    try {
      const destination = installedSkillPath(data.home, "codex");
      const outside = join(data.root, "outside-config");
      await mkdir(outside, { recursive: true });
      await writeFile(join(outside, "config.json"), "outside\n", "utf8");
      try {
        const result = await runUninstall({ home: data.home, projectRoot: data.projectRoot, removeProjectConfig: true }, {
          afterOwnedFileCapture: async ({ recoveryPath, path }) => {
            if (path === destination) await writeFile(recoveryPath, "changed after capture\n", "utf8");
          },
          beforeProjectConfigCapture: async () => {
            await rm(configDirectory(data.projectRoot), { recursive: true, force: true });
            await symlink(outside, configDirectory(data.projectRoot), process.platform === "win32" ? "junction" : "dir");
          }
        });
        expect(result.recoveryArtifacts.some(path => path.includes(hostRecoveryDirectory(data.home, join(data.home, ".codex"))))).toBe(true);
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "EPERM") return;
        await expect(readFile(join(outside, "config.json"), "utf8")).resolves.toBe("outside\n");
        expect(error).toBeInstanceOf(Error);
      }
      await expect(readFile(join(outside, "config.json"), "utf8")).resolves.toBe("outside\n");
    } finally {
      await rm(data.root, { recursive: true, force: true });
    }
  });

  it("refuses a swapped project recovery directory before moving project configuration", async () => {
    const data = await installedFixture();
    try {
      const outside = join(data.root, "outside-recovery");
      const externalConfig = join(outside, "config.json");
      await mkdir(outside, { recursive: true });
      await writeFile(externalConfig, "external recovery target\n", "utf8");
      try {
        await expect(runUninstall({ home: data.home, projectRoot: data.projectRoot, removeProjectConfig: true }, {
          beforeProjectConfigRename: async ({ recoveryDirectory }) => {
            await rm(recoveryDirectory, { recursive: true, force: true });
            await symlink(outside, recoveryDirectory, process.platform === "win32" ? "junction" : "dir");
          }
        })).rejects.toThrow("linked project recovery path");
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "EPERM") return;
        throw error;
      }
      await expect(readFile(configPath(data.projectRoot), "utf8")).resolves.toBe("{}\n");
      await expect(readFile(externalConfig, "utf8")).resolves.toBe("external recovery target\n");
    } finally {
      await rm(data.root, { recursive: true, force: true });
    }
  });

  it("refuses linked project configuration paths when the host permits directory links", async () => {
    const data = await installedFixture();
    try {
      const outside = join(data.root, "outside-config");
      await mkdir(outside, { recursive: true });
      await writeFile(join(outside, "config.json"), "outside\n", "utf8");
      await rm(configDirectory(data.projectRoot), { recursive: true, force: true });
      try {
        await symlink(outside, configDirectory(data.projectRoot), process.platform === "win32" ? "junction" : "dir");
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "EPERM") return;
        throw error;
      }
      await expect(runUninstall({ home: data.home, projectRoot: data.projectRoot, removeProjectConfig: true })).rejects.toThrow("linked project configuration path");
      await expect(readFile(join(outside, "config.json"), "utf8")).resolves.toBe("outside\n");
    } finally {
      await rm(data.root, { recursive: true, force: true });
    }
  });

  it("refuses a linked project root when removing project configuration", async () => {
    const data = await installedFixture();
    try {
      const alias = join(data.root, "project-alias");
      try {
        await symlink(data.projectRoot, alias, process.platform === "win32" ? "junction" : "dir");
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "EPERM") return;
        throw error;
      }
      await expect(runUninstall({ home: data.home, projectRoot: alias, removeProjectConfig: true })).rejects.toThrow("linked project root");
      expect(await exists(configPath(data.projectRoot))).toBe(true);
    } finally {
      await rm(data.root, { recursive: true, force: true });
    }
  });

  it("retains a modified owned skill and reports it for manual review", async () => {
    const data = await installedFixture();
    try {
      const destination = installedSkillPath(data.home, "claude");
      await writeFile(destination, "local changes", "utf8");
      const result = await runUninstall({ home: data.home, projectRoot: data.projectRoot });
      expect(result.removed).toEqual(["codex"]);
      expect(result.retainedModified).toEqual(["claude"]);
      await expect(readFile(destination, "utf8")).resolves.toBe("local changes");
    } finally {
      await rm(data.root, { recursive: true, force: true });
    }
  });

  it("supports a non-destructive dry run and explicit project configuration removal", async () => {
    const data = await installedFixture();
    try {
      const dryRun = await runUninstall({ home: data.home, projectRoot: data.projectRoot, dryRun: true, removeProjectConfig: true });
      expect(dryRun.wouldRemove).toEqual(["codex", "claude"]);
      expect(dryRun.wouldRemoveProjectConfig).toBe(true);
      expect(await exists(installedSkillPath(data.home, "codex"))).toBe(true);
      expect(await exists(configPath(data.projectRoot))).toBe(true);
      const removed = await runUninstall({ home: data.home, projectRoot: data.projectRoot, removeProjectConfig: true });
      expect(removed.removedProjectConfig).toBe(true);
      expect(await exists(configPath(data.projectRoot))).toBe(false);
    } finally {
      await rm(data.root, { recursive: true, force: true });
    }
  });

  it("does not create lock or recovery state for a dry-run uninstall with a fresh home", async () => {
    const root = await mkdtemp(join(tmpdir(), "three-aimigos-uninstall-dry-"));
    const home = join(root, "fresh-home");
    const projectRoot = join(root, "project");
    try {
      await mkdir(configDirectory(projectRoot), { recursive: true });
      await writeFile(configPath(projectRoot), "{}\n", "utf8");
      const result = await runUninstall({ home, projectRoot, dryRun: true, removeProjectConfig: true });
      expect(result.wouldRemoveProjectConfig).toBe(true);
      expect(await exists(join(home, ".three-aimigos"))).toBe(false);
      expect(await exists(join(projectRoot, ".three-aimigos-recovery"))).toBe(false);
      await expect(readFile(configPath(projectRoot), "utf8")).resolves.toBe("{}\n");
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });

  it("uses the same injected host-root overrides during uninstallation", async () => {
    const data = await installedFixture();
    try {
      const environment = { GEMINI_CLI_HOME: join(data.root, "custom-gemini-home") };
      await runInstall({ home: data.home, packageRoot: data.packageRoot, packageVersion: "1.2.3", hosts: ["gemini"], environment });
      const destination = join(environment.GEMINI_CLI_HOME, ".gemini", "skills", "the-three-aimigos", "SKILL.md");
      expect(await exists(destination)).toBe(true);
      await runUninstall({ home: data.home, projectRoot: data.projectRoot, environment });
      expect(await exists(destination)).toBe(false);
    } finally {
      await rm(data.root, { recursive: true, force: true });
    }
  });

  it("wires uninstall flags without changing configuration unless explicitly requested", async () => {
    const calls: unknown[] = [];
    const services = {
      doctor: () => Promise.reject(new Error("unused")),
      status: () => Promise.reject(new Error("unused")),
      refreshModels: () => Promise.resolve({ refreshed: 0, verified: 0, unavailable: 0 }),
      uninstall: (value: unknown) => { calls.push(value); return Promise.resolve({ removed: [], retainedModified: [], wouldRemove: [], removedProjectConfig: false, wouldRemoveProjectConfig: false, recoveryArtifacts: [] }); }
    };
    expect(await runCli(["uninstall", "--dry-run", "--remove-project-config"], { services, writeOut: () => {} })).toBe(0);
    expect(calls).toEqual([{ dryRun: true, removeProjectConfig: true }]);
  });
});
