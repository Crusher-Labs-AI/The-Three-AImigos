import { copyFile, mkdir, mkdtemp, readFile, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

import { execa } from "execa";
import { describe, expect, it } from "vitest";

interface PackFile {
  path: string;
}

interface PackResult {
  filename: string;
  name: string;
  version: string;
  files: PackFile[];
}

interface PackageManifest {
  bin?: Record<string, string>;
  scripts?: Record<string, string>;
}

async function copyTrackedSource(destination: string): Promise<void> {
  const { stdout } = await execa("git", ["ls-files", "-z"]);
  const paths = stdout.split("\0").filter(Boolean);

  await Promise.all(paths.map(async path => {
    const target = join(destination, path);
    await mkdir(dirname(target), { recursive: true });
    await copyFile(path, target);
  }));

  await symlink(
    join(process.cwd(), "node_modules"),
    join(destination, "node_modules"),
    process.platform === "win32" ? "junction" : "dir"
  );
}

describe("npm release package", () => {
  it("builds the CLI during packaging without recursively invoking verification", async () => {
    const manifest = JSON.parse(await readFile("package.json", "utf8")) as PackageManifest;

    expect(manifest.scripts?.prepack).toBe("npm run build");
    expect(manifest.scripts?.prepack).not.toMatch(/(?:test|verify|pack)/i);
    expect(manifest.bin).toEqual({ "three-aimigos": "dist/cli.js" });
  });

  it("packs and installs a working CLI from tracked source without a prebuilt dist directory", async () => {
    const temporaryRoot = await mkdtemp(join(tmpdir(), "three-aimigos-package-test-"));

    try {
      const sourceRoot = join(temporaryRoot, "source");
      const packRoot = join(temporaryRoot, "pack");
      const installRoot = join(temporaryRoot, "install");
      await mkdir(sourceRoot, { recursive: true });
      await mkdir(packRoot, { recursive: true });
      await copyTrackedSource(sourceRoot);

      const { stdout } = await execa(
        "npm",
        ["pack", "--json", "--silent", "--pack-destination", packRoot],
        { cwd: sourceRoot }
      );
      const jsonStart = stdout.lastIndexOf("\n[");
      const jsonOutput = jsonStart >= 0 ? stdout.slice(jsonStart + 1) : stdout;
      const [result] = JSON.parse(jsonOutput) as PackResult[];
      if (result === undefined) throw new Error("npm pack did not return a package result");
      const paths = result.files.map(file => file.path);

      expect(result).toMatchObject({
        filename: "the-three-aimigos-1.1.0-beta.16.tgz",
        name: "the-three-aimigos",
        version: "1.1.0-beta.16"
      });

      for (const requiredPath of [
        ".claude-plugin/marketplace.json",
        ".claude-plugin/plugin.json",
        ".codex-plugin/plugin.json",
        "CHANGELOG.md",
        "CONTRIBUTING.md",
        "LICENSE",
        "README.md",
        "SECURITY.md",
        "assets/dashboard/dashboard.css",
        "assets/dashboard/dashboard.js",
        "assets/dashboard/index.html",
        "dist/cli.js",
        "docs/assets/three-aimigos-social-1280x640.png",
        "docs/installation.md",
        "docs/mac-install.md",
        "docs/model-catalog.md",
        "docs/quick-install.md",
        "docs/release-notes-v1.1.0-beta.16.md",
        "docs/roles.md",
        "docs/security.md",
        "docs/troubleshooting.md",
        "docs/usage.md",
        "gemini-extension.json",
        "package.json",
        "scripts/setup-path.ps1",
        "skills/the-three-aimigos/SKILL.md",
        "skills/the-three-aimigos/references/response-contracts.md",
        "skills/the-three-aimigos/references/routing-policy.md"
      ]) {
        expect(paths, requiredPath).toContain(requiredPath);
      }

      for (const privatePath of ["src/", "tests/", ".three-aimigos/", ".superpowers/"]) {
        expect(paths.some(path => path.startsWith(privatePath)), privatePath).toBe(false);
      }

      const archivePath = join(packRoot, result.filename);
      await execa(
        "npm",
        ["install", "--global", "--prefix", installRoot, archivePath, "--ignore-scripts", "--no-audit", "--no-fund"]
      );
      const cliPath = process.platform === "win32"
        ? join(installRoot, "three-aimigos.cmd")
        : join(installRoot, "bin", "three-aimigos");
      const { stdout: version } = await execa(cliPath, ["--version"]);
      expect(version.trim()).toBe("1.1.0-beta.16");
    } finally {
      await rm(temporaryRoot, { recursive: true, force: true });
    }
  }, 60_000);
});
