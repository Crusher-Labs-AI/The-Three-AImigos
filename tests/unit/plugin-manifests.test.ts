import { readdir, readFile } from "node:fs/promises";
import { relative, resolve } from "node:path";

import { describe, expect, it } from "vitest";

const root = resolve(".");
const packagePath = resolve(root, "package.json");
const codexManifestPath = resolve(root, ".codex-plugin", "plugin.json");
const claudeManifestPath = resolve(root, ".claude-plugin", "plugin.json");
const marketplacePath = resolve(root, ".claude-plugin", "marketplace.json");
const geminiManifestPath = resolve(root, "gemini-extension.json");
const skillsRoot = resolve(root, "skills");
const canonicalSkillPath = resolve(root, "skills", "the-three-aimigos", "SKILL.md");

const identity = {
  name: "the-three-aimigos",
      version: "1.1.0-beta.13",
  repository: "https://github.com/iambigd60/The-Three-AImigos",
  license: "MIT",
  author: { name: "iambigd60" }
} as const;

const prohibitedComponents = new Set([
  "mcp",
  "mcpservers",
  "apps",
  "hooks",
  "agents",
  "credentials",
  "settings",
  "commands"
]);

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function expectRecord(value: unknown): asserts value is JsonRecord {
  expect(isRecord(value)).toBe(true);
}

async function readJson(path: string): Promise<JsonRecord> {
  const parsed: unknown = JSON.parse(await readFile(path, "utf8"));
  expectRecord(parsed);
  return parsed;
}

function expectNoProhibitedComponents(value: unknown): void {
  if (Array.isArray(value)) {
    for (const item of value) expectNoProhibitedComponents(item);
    return;
  }
  if (!isRecord(value)) return;

  for (const [key, item] of Object.entries(value)) {
    expect(prohibitedComponents.has(key.toLowerCase())).toBe(false);
    expectNoProhibitedComponents(item);
  }
}

function expectCanonicalSkillPath(path: unknown): void {
  expect(path).toBe("./skills");
  expect(resolve(root, path as string, "the-three-aimigos", "SKILL.md")).toBe(canonicalSkillPath);
}

async function discoveredSkillPaths(): Promise<string[]> {
  const entries = await readdir(skillsRoot, { recursive: true });
  return entries
    .filter(entry => entry.endsWith("SKILL.md"))
    .map(entry => relative(skillsRoot, resolve(skillsRoot, entry)).replaceAll("\\", "/"))
    .sort();
}

describe("plugin manifests", () => {
  it("parses JSON and aligns the shared package identity", async () => {
    const [pkg, codex, claude, marketplace, gemini] = await Promise.all([
      readJson(packagePath),
      readJson(codexManifestPath),
      readJson(claudeManifestPath),
      readJson(marketplacePath),
      readJson(geminiManifestPath)
    ]);

    expect(pkg.description).toBe("A multi-provider AI orchestration plugin for IDE terminals.");
    expect(codex).toMatchObject({ ...identity, description: pkg.description });
    expect(claude).toMatchObject({ ...identity, description: pkg.description });
    expect(gemini).toEqual({
      name: identity.name,
      version: identity.version,
      description: pkg.description
    });
    expect(marketplace).toMatchObject({
      name: identity.name,
      description: pkg.description,
      owner: identity.author
    });
  });

  it("resolves the only declared host skill to the canonical package skill", async () => {
    const [codex, claude, marketplace, gemini, skill] = await Promise.all([
      readJson(codexManifestPath),
      readJson(claudeManifestPath),
      readJson(marketplacePath),
      readJson(geminiManifestPath),
      readFile(canonicalSkillPath, "utf8")
    ]);

    expectCanonicalSkillPath(codex.skills);
    expectCanonicalSkillPath(claude.skills);
    expect(skill).toMatch(/^---\r?\nname: the-three-aimigos\r?\n/);
    expect(await discoveredSkillPaths()).toEqual(["the-three-aimigos/SKILL.md"]);
    for (const manifest of [codex, claude, marketplace, gemini]) expectNoProhibitedComponents(manifest);
    expect(Object.keys(gemini).sort()).toEqual(["description", "name", "version"]);
    expect(Object.keys(codex).sort()).toEqual([
      "author",
      "description",
      "interface",
      "license",
      "name",
      "repository",
      "skills",
      "version"
    ]);
    expect(codex.interface).toEqual({
      displayName: "The Three AImigos",
      shortDescription: "A multi-provider AI orchestration plugin for IDE terminals.",
      longDescription: "A multi-provider AI orchestration plugin for IDE terminals.",
      developerName: "iambigd60",
      category: "productivity",
      capabilities: ["Interactive capability only"],
      defaultPrompt: "Use the Three AImigos skill for the requested work."
    });
  });

  it("defines exactly one Claude marketplace plugin from the required GitHub source", async () => {
    const marketplace = await readJson(marketplacePath);

    expect(marketplace).toMatchObject({
      name: identity.name,
      description: "A multi-provider AI orchestration plugin for IDE terminals.",
      owner: identity.author
    });
    expect(marketplace.plugins).toEqual([{
      name: identity.name,
      version: identity.version,
      description: "A multi-provider AI orchestration plugin for IDE terminals.",
      author: identity.author,
      license: identity.license,
      source: {
        source: "github",
        repo: "iambigd60/The-Three-AImigos"
      }
    }]);
  });
});
