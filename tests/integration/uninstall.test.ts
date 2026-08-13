import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import { configPath } from "../../src/config/paths.js";
import { installedSkillPath, runInstall } from "../../src/application/install.js";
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
  await writeFile(join(packageRoot, "skills", "the-three-aimigos", "SKILL.md"), "# Three AIMigos\n", "utf8");
  await writeFile(configPath(projectRoot), "{}\n", "utf8");
  await runInstall({ home, packageRoot, packageVersion: "1.2.3", hosts: ["codex", "claude"] });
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

  it("wires uninstall flags without changing configuration unless explicitly requested", async () => {
    const calls: unknown[] = [];
    const services = {
      doctor: () => Promise.reject(new Error("unused")),
      status: () => Promise.reject(new Error("unused")),
      refreshModels: () => Promise.resolve({ refreshed: 0, verified: 0, unavailable: 0 }),
      uninstall: (value: unknown) => { calls.push(value); return Promise.resolve({ removed: [], retainedModified: [], wouldRemove: [], removedProjectConfig: false, wouldRemoveProjectConfig: false }); }
    };
    expect(await runCli(["uninstall", "--dry-run", "--remove-project-config"], { services, writeOut: () => {} })).toBe(0);
    expect(calls).toEqual([{ dryRun: true, removeProjectConfig: true }]);
  });
});
