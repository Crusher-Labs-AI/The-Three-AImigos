import { access, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { runCli } from "../../src/cli.js";
import {
  installReceiptPath,
  installedSkillPath,
  readInstallReceipt,
  runInstall,
  type InstallRequest
} from "../../src/application/install.js";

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
  await writeFile(sourceSkillPath, "# Three AIMigos\n\nUse the CLI.\n", "utf8");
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
      expect(copies).toEqual(["# Three AIMigos\n\nUse the CLI.\n", "# Three AIMigos\n\nUse the CLI.\n", "# Three AIMigos\n\nUse the CLI.\n"]);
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
      await expect(readFile(join(codexRoot, "skills", "the-three-aimigos", "SKILL.md"), "utf8")).resolves.toContain("Three AIMigos");
      await expect(readFile(join(claudeRoot, "skills", "the-three-aimigos", "SKILL.md"), "utf8")).resolves.toContain("Three AIMigos");
      await expect(readFile(join(geminiHome, ".gemini", "skills", "the-three-aimigos", "SKILL.md"), "utf8")).resolves.toContain("Three AIMigos");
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
      await writeFile(data.sourceSkillPath, "# Three AIMigos v2\n", "utf8");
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

  it("preserves the prior file and receipt when receipt publication fails", async () => {
    const data = await fixture();
    try {
      await runInstall(request(data, ["codex"]));
      const oldReceipt = await readInstallReceipt(data.home);
      await writeFile(data.sourceSkillPath, "# Three AIMigos v2\n", "utf8");
      await expect(runInstall(request(data, ["codex"]), {
        beforeReceiptPublish: () => Promise.reject(new Error("receipt write failed"))
      })).rejects.toThrow("receipt write failed");
      await expect(readFile(installedSkillPath(data.home, "codex"), "utf8")).resolves.toBe("# Three AIMigos\n\nUse the CLI.\n");
      expect(await readInstallReceipt(data.home)).toEqual(oldReceipt);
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
      await expect(readFile(installedSkillPath(data.home, "codex"), "utf8")).resolves.toContain("Three AIMigos");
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
      expect(await readFile(installedSkillPath(data.home, "claude"), "utf8")).toContain("Three AIMigos");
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
      install: (value: unknown) => { calls.push(value); return Promise.resolve({ installed: ["codex" as const], updated: [], refusedUnowned: [], retainedModified: [], wouldInstall: [] }); }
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
    const conflicts = { ...services, install: () => Promise.resolve({ installed: [], updated: [], refusedUnowned: ["codex" as const], retainedModified: [], wouldInstall: [] }) };
    expect(await runCli(["install", "--host", "codex"], { services: conflicts, writeOut: () => {} })).toBe(1);
  });
});
