import { access, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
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
  return { home: fixtureData.home, packageRoot: fixtureData.packageRoot, packageVersion: "1.2.3", hosts };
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
  });
});
