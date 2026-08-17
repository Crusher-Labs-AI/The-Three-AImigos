import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createDefaultCliServices, runCli } from "../../src/cli.js";
import { saveProjectConfig } from "../../src/config/store.js";

const roots: string[] = [];

afterEach(async () => Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true }))));

describe("CLI usage errors", () => {
  it("directs an initialized project to configure instead of reporting a generic failure", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-cli-error-"));
    roots.push(root);
    await saveProjectConfig(root, {
      schemaVersion: 1,
      profile: "standard",
      roles: {
        architect: { provider: "anthropic", model: "claude-opus-4-8", availability: "verified" },
        auditor: { provider: "openai", model: "gpt-5.5", availability: "verified" },
        visionary: { provider: "google-gemini", model: "gemini-3.5-flash", availability: "verified" }
      },
      requireCrossProviderAuditor: true,
      maxAuditRounds: 2,
      retention: "summary",
      allowFullCouncil: true
    });
    const output: string[] = [];
    const errors: string[] = [];

    await expect(runCli(["init"], {
      services: createDefaultCliServices(root, {}, value => output.push(value)),
      writeOut: value => output.push(value),
      writeErr: value => errors.push(value)
    })).resolves.toBe(2);

    expect(output).toEqual([]);
    expect(errors.join("")).toBe("Error: Project is already initialized. Run three-aimigos configure to change its configuration.\n");
  });

  it("shows start usage when the required objective is missing", async () => {
    const root = await mkdtemp(join(tmpdir(), "aimigos-cli-error-"));
    roots.push(root);
    const output: string[] = [];
    const errors: string[] = [];

    await expect(runCli(["start"], {
      services: createDefaultCliServices(root),
      writeOut: value => output.push(value),
      writeErr: value => errors.push(value)
    })).resolves.toBe(2);

    expect(output).toEqual([]);
    expect(errors.join("")).toBe("Error: Missing workflow objective. Usage: three-aimigos start \"<objective>\".\n");
  });
});
