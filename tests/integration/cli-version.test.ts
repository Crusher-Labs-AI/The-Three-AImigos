import { execa } from "execa";
import { describe, expect, it } from "vitest";

describe("three-aimigos CLI", () => {
  it("prints the package version", async () => {
    const result = await execa("node", ["dist/cli.js", "--version"]);
    expect(result.stdout).toBe("0.1.0-alpha.0");
  });
});
