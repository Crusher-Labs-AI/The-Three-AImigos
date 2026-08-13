import { access, mkdir, mkdtemp, readFile, rename, rm, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import {
  installReceiptPath,
  installedSkillPath,
  hostIntegrationJournalPath,
  hostRecoveryDirectory,
  readInstallReceipt,
  runInstall,
  type InstallRequest
} from "../../src/application/install.js";
import { runUninstall } from "../../src/application/uninstall.js";

async function exists(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch {
    return false;
  }
}

async function fixture(): Promise<{ home: string; packageRoot: string; sourceSkillPath: string }> {
  const root = await mkdtemp(join(tmpdir(), "three-aimigos-install-"));
  const home = join(root, "home");
  const packageRoot = join(root, "package");
  const sourceSkillPath = join(packageRoot, "skills", "the-three-aimigos", "SKILL.md");
  await mkdir(join(home), { recursive: true });
  await mkdir(join(packageRoot, "skills", "the-three-aimigos"), { recursive: true });
  await writeFile(sourceSkillPath, "# Three Aimigos\n\nUse the CLI.\n", "utf8");
  return { home, packageRoot, sourceSkillPath };
}

function request(fixtureData: { home: string; packageRoot: string }, hosts: readonly ("codex" | "claude" | "gemini")[]): InstallRequest {
  return { home: fixtureData.home, packageRoot: fixtureData.packageRoot, packageVersion: "1.2.3", hosts, environment: {} };
}

describe("host skill installation", () => {
  it("copies the canonical skill unchanged to every selected host and records its hashes", async () => {
    const data = await fixture();
    try {
      const result = await runInstall({ ...request(data, ["codex", "claude", "gemini"]), sourceSkillPath: data.sourceSkillPath });
      const copies = await Promise.all((["codex", "claude", "gemini"] as const).map(host => readFile(installedSkillPath(data.home, host), "utf8")));
      expect(copies).toEqual(["# Three Aimigos\n\nUse the CLI.\n", "# Three Aimigos\n\nUse the CLI.\n", "# Three Aimigos\n\nUse the CLI.\n"]);
      expect(result.installed).toEqual(["codex", "claude", "gemini"]);
      const receipt = await readInstallReceipt(data.home);
      expect(receipt).toMatchObject({
        packageVersion: "1.2.3",
        files: [
          { host: "codex" },
          { host: "claude" },
          { host: "gemini" }
        ]
      });
      expect(receipt?.files.every(file => /^[a-f0-9]{64}$/.test(file.sha256))).toBe(true);
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("installs every regular file from the canonical skill directory and receipts logical paths", async () => {
    const data = await fixture();
    try {
      await mkdir(join(data.packageRoot, "skills", "the-three-aimigos", "references"), { recursive: true });
      await writeFile(join(data.packageRoot, "skills", "the-three-aimigos", "references", "handoff.md"), "Use the bounded handoff.\n", "utf8");
      await runInstall(request(data, ["codex", "claude"]));
      await expect(readFile(join(data.home, ".codex", "skills", "the-three-aimigos", "references", "handoff.md"), "utf8")).resolves.toBe("Use the bounded handoff.\n");
      await expect(readFile(join(data.home, ".claude", "skills", "the-three-aimigos", "references", "handoff.md"), "utf8")).resolves.toBe("Use the bounded handoff.\n");
      expect(await readInstallReceipt(data.home)).toMatchObject({ files: [
        { host: "codex", logicalPath: "SKILL.md" },
        { host: "codex", logicalPath: "references/handoff.md" },
        { host: "claude", logicalPath: "SKILL.md" },
        { host: "claude", logicalPath: "references/handoff.md" }
      ] });
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("honors absolute host-root overrides and rejects relative override paths", async () => {
    const data = await fixture();
    try {
      const codexRoot = join(data.home, "..", "custom-codex");
      const claudeRoot = join(data.home, "..", "custom-claude");
      const geminiHome = join(data.home, "..", "custom-gemini-home");
      const environment = { CODEX_HOME: codexRoot, CLAUDE_CONFIG_DIR: claudeRoot, GEMINI_CLI_HOME: geminiHome };
      await runInstall({ ...request(data, ["codex", "claude", "gemini"]), environment });
      await expect(readFile(join(codexRoot, "skills", "the-three-aimigos", "SKILL.md"), "utf8")).resolves.toContain("Three Aimigos");
      await expect(readFile(join(claudeRoot, "skills", "the-three-aimigos", "SKILL.md"), "utf8")).resolves.toContain("Three Aimigos");
      await expect(readFile(join(geminiHome, ".gemini", "skills", "the-three-aimigos", "SKILL.md"), "utf8")).resolves.toContain("Three Aimigos");
      await expect(runInstall({ ...request(data, ["codex"]), environment: { CODEX_HOME: "relative" } })).rejects.toThrow("Invalid CODEX_HOME");
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("rejects canonical skill directory links without copying their targets", async () => {
    const data = await fixture();
    try {
      const outside = join(data.home, "..", "outside-reference");
      await mkdir(outside, { recursive: true });
      await writeFile(join(outside, "handoff.md"), "outside\n", "utf8");
      try {
        await symlink(outside, join(data.packageRoot, "skills", "the-three-aimigos", "references"), process.platform === "win32" ? "junction" : "dir");
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "EPERM") return;
        throw error;
      }
      await expect(runInstall(request(data, ["codex"]))).rejects.toThrow("Canonical skill contains an unsafe path");
      expect(await exists(installedSkillPath(data.home, "codex"))).toBe(false);
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("retains a file edited after ownership validation instead of replacing it", async () => {
    const data = await fixture();
    try {
      await runInstall(request(data, ["codex"]));
      await writeFile(data.sourceSkillPath, "# Three Aimigos v2\n", "utf8");
      const result = await runInstall(request(data, ["codex"]), {
        beforeOwnedFileCapture: async ({ path }) => { await writeFile(path, "editor changes\n", "utf8"); }
      });
      expect(result.retainedModified).toEqual(["codex"]);
      await expect(readFile(installedSkillPath(data.home, "codex"), "utf8")).resolves.toBe("editor changes\n");
      const receipt = await readInstallReceipt(data.home);
      expect(receipt?.files.find(file => file.host === "codex" && file.logicalPath === "SKILL.md")?.sha256).toMatch(/^[a-f0-9]{64}$/);
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("binds ownership to its installed root when environment overrides later change", async () => {
    const data = await fixture();
    try {
      const originalRoot = join(data.home, "..", "original-codex");
      const changedRoot = join(data.home, "..", "changed-codex");
      await runInstall({ ...request(data, ["codex"]), environment: { CODEX_HOME: originalRoot } });
      const unowned = join(changedRoot, "skills", "the-three-aimigos", "SKILL.md");
      await mkdir(join(unowned, ".."), { recursive: true });
      await writeFile(unowned, "# Three Aimigos\n\nUse the CLI.\n", "utf8");
      const receipt = await readInstallReceipt(data.home);
      expect(receipt?.files[0]).toMatchObject({ configRoot: originalRoot, skillRoot: join(originalRoot, "skills", "the-three-aimigos") });
      await runUninstall({ home: data.home, projectRoot: data.home, environment: { CODEX_HOME: changedRoot } });
      expect(await exists(join(originalRoot, "skills", "the-three-aimigos", "SKILL.md"))).toBe(false);
      await expect(readFile(unowned, "utf8")).resolves.toBe("# Three Aimigos\n\nUse the CLI.\n");
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("fails safe on pre-root-bound receipts rather than deleting under a changed environment", async () => {
    const data = await fixture();
    try {
      const changedRoot = join(data.home, "..", "changed-codex");
      const unowned = join(changedRoot, "skills", "the-three-aimigos", "SKILL.md");
      await mkdir(join(unowned, ".."), { recursive: true });
      await writeFile(unowned, "# Three Aimigos\n\nUse the CLI.\n", "utf8");
      await mkdir(join(data.home, ".three-aimigos"), { recursive: true });
      await writeFile(installReceiptPath(data.home), JSON.stringify({
        schemaVersion: 2,
        packageVersion: "1.2.3",
        files: [{ host: "codex", logicalPath: "SKILL.md", packageVersion: "1.2.3", sha256: "e".repeat(64) }]
      }), "utf8");
      await expect(runUninstall({ home: data.home, projectRoot: data.home, environment: { CODEX_HOME: changedRoot } })).rejects.toThrow("requires repair");
      await expect(readFile(unowned, "utf8")).resolves.toBe("# Three Aimigos\n\nUse the CLI.\n");
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("keeps the captured original in the explicit recovery directory after a post-capture mutation", async () => {
    const data = await fixture();
    try {
      await runInstall(request(data, ["codex"]));
      await writeFile(data.sourceSkillPath, "# Three Aimigos v2\n", "utf8");
      const result = await runInstall(request(data, ["codex"]), {
        afterOwnedFileCapture: async ({ recoveryPath }) => { await writeFile(recoveryPath, "changed through an open handle\n", "utf8"); }
      });
      expect(result.updated).toEqual(["codex"]);
      expect(result.recoveryArtifacts).toHaveLength(1);
      expect(result.recoveryArtifacts[0]).toContain(hostRecoveryDirectory(data.home, join(data.home, ".codex")));
      await expect(readFile(result.recoveryArtifacts[0] ?? "", "utf8")).resolves.toBe("changed through an open handle\n");
      await expect(readFile(installedSkillPath(data.home, "codex"), "utf8")).resolves.toBe("# Three Aimigos v2\n");
      expect(await readInstallReceipt(data.home)).toMatchObject({ recovery: [{ path: result.recoveryArtifacts[0] }] });
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("recovers a destination published before its receipt after an interruption", async () => {
    const data = await fixture();
    try {
      await runInstall(request(data, ["codex"]));
      await writeFile(data.sourceSkillPath, "# Three Aimigos v2\n", "utf8");
      await expect(runInstall(request(data, ["codex"]), {
        afterDestinationPublish: () => Promise.reject(new Error("simulated interruption"))
      })).rejects.toThrow("simulated interruption");
      expect(await exists(hostIntegrationJournalPath(data.home))).toBe(true);
      await expect(readFile(installedSkillPath(data.home, "codex"), "utf8")).resolves.toBe("# Three Aimigos v2\n");
      await runInstall(request(data, ["codex"]));
      expect(await exists(hostIntegrationJournalPath(data.home))).toBe(false);
      const recoveredReceipt = await readInstallReceipt(data.home);
      expect(recoveredReceipt?.files.some(file => file.logicalPath === "SKILL.md" && /^[a-f0-9]{64}$/.test(file.sha256))).toBe(true);
      await runUninstall({ home: data.home, projectRoot: data.home, environment: {} });
      expect(await exists(installedSkillPath(data.home, "codex"))).toBe(false);
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("removes only unchanged obsolete packaged resources and retains modified obsolete resources", async () => {
    const data = await fixture();
    try {
      const reference = join(data.packageRoot, "skills", "the-three-aimigos", "references", "obsolete.md");
      await mkdir(join(reference, ".."), { recursive: true });
      await writeFile(reference, "old packaged reference\n", "utf8");
      await runInstall(request(data, ["codex"]));
      const destination = join(data.home, ".codex", "skills", "the-three-aimigos", "references", "obsolete.md");
      await unlink(reference);
      const removed = await runInstall(request(data, ["codex"]));
      expect(await exists(destination)).toBe(false);
      expect(removed.recoveryArtifacts).toHaveLength(1);
      await writeFile(reference, "old packaged reference\n", "utf8");
      await runInstall(request(data, ["codex"]));
      await writeFile(destination, "local obsolete edit\n", "utf8");
      await unlink(reference);
      const retained = await runInstall(request(data, ["codex"]));
      expect(retained.retainedModified).toEqual(["codex"]);
      await expect(readFile(destination, "utf8")).resolves.toBe("local obsolete edit\n");
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("refuses a source file changed to a link while snapshotting", async () => {
    const data = await fixture();
    try {
      const outside = join(data.home, "..", "outside-skill.md");
      await writeFile(outside, "outside\n", "utf8");
      try {
        await expect(runInstall(request(data, ["codex"]), {
          beforeSourceFileRead: async ({ logicalPath, path }) => {
            if (logicalPath !== "SKILL.md") return;
            await unlink(path);
            await symlink(outside, path, "file");
          }
        })).rejects.toThrow("Canonical skill contains an unsafe path");
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "EPERM") return;
        throw error;
      }
      expect(await exists(installedSkillPath(data.home, "codex"))).toBe(false);
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("preserves the prior file and receipt when receipt publication fails", async () => {
    const data = await fixture();
    try {
      await runInstall(request(data, ["codex"]));
      const oldReceipt = await readInstallReceipt(data.home);
      await writeFile(data.sourceSkillPath, "# Three Aimigos v2\n", "utf8");
      await expect(runInstall(request(data, ["codex"]), {
        beforeReceiptPublish: () => Promise.reject(new Error("receipt write failed"))
      })).rejects.toThrow("receipt write failed");
      await expect(readFile(installedSkillPath(data.home, "codex"), "utf8")).resolves.toBe("# Three Aimigos\n\nUse the CLI.\n");
      expect(await readInstallReceipt(data.home)).toEqual(oldReceipt);
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("preserves a concurrent destination replacement when receipt rollback cannot prove ownership", async () => {
    const data = await fixture();
    try {
      await runInstall(request(data, ["codex"]));
      const destination = installedSkillPath(data.home, "codex");
      await writeFile(data.sourceSkillPath, "# Three Aimigos v2\n", "utf8");
      await expect(runInstall(request(data, ["codex"]), {
        beforeReceiptPublish: async () => {
          await writeFile(destination, "concurrent replacement\n", "utf8");
          throw new Error("receipt write failed");
        }
      })).rejects.toThrow("Destination changed during rollback");
      await expect(readFile(destination, "utf8")).resolves.toBe("concurrent replacement\n");
      expect(await exists(hostIntegrationJournalPath(data.home))).toBe(true);
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("refuses a host-root swap during publish without writing the external destination", async () => {
    const data = await fixture();
    try {
      await runInstall(request(data, ["codex"]));
      await writeFile(data.sourceSkillPath, "# Three Aimigos v2\n", "utf8");
      const root = join(data.home, ".codex");
      const parked = join(data.home, "..", "parked-codex");
      const outside = join(data.home, "..", "outside-codex");
      const externalDestination = join(outside, "skills", "the-three-aimigos", "SKILL.md");
      await mkdir(join(externalDestination, ".."), { recursive: true });
      await writeFile(externalDestination, "external skill\n", "utf8");
      try {
        await expect(runInstall(request(data, ["codex"]), {
          beforeDestinationPublish: async () => {
            await rename(root, parked);
            await symlink(outside, root, process.platform === "win32" ? "junction" : "dir");
          }
        })).rejects.toThrow("Managed root changed during publish");
      } catch (error) {
        if (typeof error === "object" && error !== null && "code" in error && error.code === "EPERM") return;
        throw error;
      }
      await expect(readFile(externalDestination, "utf8")).resolves.toBe("external skill\n");
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("keeps earlier hosts recoverable when a later host fails", async () => {
    const data = await fixture();
    try {
      await expect(runInstall(request(data, ["codex", "claude"]), {
        beforeDestinationPublish: ({ host }) => host === "claude" ? Promise.reject(new Error("second host failed")) : Promise.resolve()
      })).rejects.toThrow("second host failed");
      await expect(readFile(installedSkillPath(data.home, "codex"), "utf8")).resolves.toContain("Three Aimigos");
      expect(await readInstallReceipt(data.home)).toMatchObject({ files: [{ host: "codex", logicalPath: "SKILL.md" }] });
      expect(await exists(installedSkillPath(data.home, "claude"))).toBe(false);
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("refuses to overwrite a same-name skill without a matching ownership receipt", async () => {
    const data = await fixture();
    try {
      const destination = installedSkillPath(data.home, "codex");
      await mkdir(join(destination, ".."), { recursive: true });
      await writeFile(destination, "unowned skill", "utf8");
      const result = await runInstall(request(data, ["codex", "claude"]));
      expect(result.refusedUnowned).toEqual(["codex"]);
      await expect(readFile(destination, "utf8")).resolves.toBe("unowned skill");
      expect(await readFile(installedSkillPath(data.home, "claude"), "utf8")).toContain("Three Aimigos");
      expect(JSON.parse(await readFile(installReceiptPath(data.home), "utf8")) as { files: { host: string }[] }).toMatchObject({ files: [{ host: "claude" }] });
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("dry runs without creating host files or a receipt", async () => {
    const data = await fixture();
    try {
      const result = await runInstall({ ...request(data, ["codex"]), dryRun: true });
      expect(result.wouldInstall).toEqual(["codex"]);
      expect(await exists(installedSkillPath(data.home, "codex"))).toBe(false);
      expect(await exists(installReceiptPath(data.home))).toBe(false);
      expect(await exists(join(data.home, ".three-aimigos"))).toBe(false);
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("fails closed when the packaged canonical skill is missing or options try to escape the supported hosts", async () => {
    const data = await fixture();
    try {
      await expect(runInstall({ home: data.home, packageRoot: join(data.home, "missing-package"), packageVersion: "1.2.3", hosts: ["codex"] })).rejects.toThrow("Canonical skill is unavailable");
      await expect(runInstall({ ...request(data, ["codex"]), hosts: ["../../outside"] as never })).rejects.toThrow("Invalid install hosts");
      expect(await exists(installReceiptPath(data.home))).toBe(false);
    } finally {
      await rm(join(data.home, ".."), { recursive: true, force: true });
    }
  });

  it("wires the install command with strict host and dry-run options", async () => {
    const calls: unknown[] = [];
    const services = {
      doctor: () => Promise.reject(new Error("unused")),
      status: () => Promise.reject(new Error("unused")),
      refreshModels: () => Promise.resolve({ refreshed: 0, verified: 0, unavailable: 0 }),
      install: (value: unknown) => { calls.push(value); return Promise.resolve({ installed: ["codex" as const], updated: [], refusedUnowned: [], retainedModified: [], wouldInstall: [], recoveryArtifacts: [] }); }
    };
    const output: string[] = [];
    expect(await runCli(["install", "--host", "codex", "--dry-run"], { services, writeOut: value => output.push(value) })).toBe(0);
    expect(calls).toEqual([{ hosts: ["codex"], dryRun: true }]);
    expect(output.join("")).toContain("codex");
    expect(await runCli(["install", "--host", "../../outside"], { services, writeOut: () => {} })).toBe(2);
    const errors: string[] = [];
    const unavailable = { ...services, install: () => Promise.reject(new Error("Canonical skill is unavailable")) };
    expect(await runCli(["install", "--dry-run"], { services: unavailable, writeOut: () => {}, writeErr: value => errors.push(value) })).toBe(2);
    expect(errors).toEqual(["Error: Canonical skill is unavailable\n"]);
    const conflicts = { ...services, install: () => Promise.resolve({ installed: [], updated: [], refusedUnowned: ["codex" as const], retainedModified: [], wouldInstall: [], recoveryArtifacts: [] }) };
    expect(await runCli(["install", "--host", "codex"], { services: conflicts, writeOut: () => {} })).toBe(1);
  });
});
