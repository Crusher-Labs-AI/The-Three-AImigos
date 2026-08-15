import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { execa } from "execa";
import { describe, expect, it } from "vitest";

import packageJson from "../../package.json" with { type: "json" };

describe("linked three-aimigos CLI", () => {
  it("runs through an npm-style linked package path", async () => {
    const root = await mkdtemp(join(tmpdir(), "three-aimigos-cli-link-"));
    const packageLink = join(root, "the-three-aimigos");
    try {
      await symlink(resolve("."), packageLink, process.platform === "win32" ? "junction" : "dir");
      const result = await execa("node", [join(packageLink, "dist", "cli.js"), "--version"]);
      expect(result.stdout).toBe(packageJson.version);
    } finally {
      await rm(root, { recursive: true, force: true });
    }
  });
});
