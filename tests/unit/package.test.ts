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

describe("npm release package", () => {
  it("packs every runtime, integration, dashboard, and public documentation artifact", async () => {
    const { stdout } = await execa("npm", ["pack", "--json", "--dry-run", "--ignore-scripts"]);
    const [result] = JSON.parse(stdout) as PackResult[];
    if (result === undefined) throw new Error("npm pack did not return a package result");
    const paths = result.files.map(file => file.path);

    expect(result).toMatchObject({
      filename: "the-three-aimigos-1.1.0-beta.1.tgz",
      name: "the-three-aimigos",
      version: "1.1.0-beta.1"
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
      "docs/model-catalog.md",
      "docs/quick-install.md",
      "docs/release-notes-v1.1.0-beta.1.md",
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
  }, 20_000);
});
