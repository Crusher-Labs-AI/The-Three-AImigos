import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

const publicDocPaths = [
  "README.md",
  "docs/installation.md",
  "docs/usage.md",
  "docs/roles.md",
  "docs/model-catalog.md",
  "docs/security.md",
  "docs/troubleshooting.md",
  "CONTRIBUTING.md",
  "SECURITY.md",
  "CHANGELOG.md",
  "LICENSE"
] as const;

async function readPublicDocs(): Promise<{ all: string; readme: string }> {
  const entries = await Promise.all(publicDocPaths.map(async path => ({
    path,
    content: await readFile(path, "utf8")
  })));
  const readme = entries.find(entry => entry.path === "README.md")?.content;
  if (readme === undefined) throw new Error("README.md is not part of the public documentation set");
  return {
    all: entries.map(entry => `# ${entry.path}\n${entry.content}`).join("\n"),
    readme
  };
}

describe("public documentation", () => {
  it("documents the exact public CLI surface", async () => {
    const { all } = await readPublicDocs();
    const signatures = [
      "three-aimigos install [--host codex|claude|gemini|all] [--dry-run]",
      "three-aimigos init",
      "three-aimigos configure",
      "three-aimigos doctor [--json]",
      "three-aimigos prerequisites [--json]",
      "three-aimigos models refresh [--allow-probe]",
      "three-aimigos start <objective> [--acceptance <criterion>] [--path <path>] [--capability <need>] [--role <role>] [--material] [--whole-repository]",
      "three-aimigos status [--json]",
      "three-aimigos uninstall [--dry-run] [--remove-project-config]"
    ];

    for (const signature of signatures) expect(all).toContain(signature);
  });

  it("does not present path-only starts as executable provider workflows", async () => {
    const workflowDocPaths = ["README.md", "docs/usage.md", "docs/troubleshooting.md"] as const;
    const workflowDocs = await Promise.all(workflowDocPaths.map(async path => ({
      path,
      content: await readFile(path, "utf8")
    })));

    for (const { path, content } of workflowDocs) {
      expect(content, path).toMatch(/`?--whole-repository`? is currently required for executable provider workflows/i);
      expect(content, path).toMatch(/path-only starts fail closed before provider calls/i);

      const powershellExamples = content.match(/```powershell\s*\n[\s\S]*?```/g) ?? [];
      for (const example of powershellExamples) {
        expect(example, path).not.toMatch(/three-aimigos start[^\r\n]*--path/i);
      }
    }
  });

  it("distinguishes future npm, repository, CLI-host, and host-native installation routes", async () => {
    const { all } = await readPublicDocs();
    for (const value of [
      "npm install -g the-three-aimigos@next",
      "npm ci",
      "npm run build",
      "npm run prerequisites",
      "npm link",
      "three-aimigos install --host codex",
      "three-aimigos install --host claude",
      "three-aimigos install --host gemini",
      "/plugin marketplace add iambigd60/The-Three-AImigos",
      "/plugin install the-three-aimigos@the-three-aimigos",
      "gemini extensions install <source>"
    ]) expect(all).toContain(value);
    expect(all).toMatch(/private repository/i);
    expect(all).toMatch(/not yet published/i);
  });

  it("documents provider prerequisites and the real local host destinations", async () => {
    const { all } = await readPublicDocs();
    for (const value of [
      "Codex",
      "Claude Code",
      "Gemini CLI",
      "npm install -g @openai/codex",
      "irm https://claude.ai/install.ps1 | iex",
      "curl -fsSL https://claude.ai/install.sh | bash",
      "npm install -g @google/gemini-cli",
      "three-aimigos prerequisites",
      "$CODEX_HOME/skills/the-three-aimigos",
      "~/.codex/skills/the-three-aimigos",
      "$CLAUDE_CONFIG_DIR/skills/the-three-aimigos",
      "~/.claude/skills/the-three-aimigos",
      "$GEMINI_CLI_HOME/.gemini/skills/the-three-aimigos",
      "~/.gemini/skills/the-three-aimigos"
    ]) expect(all).toContain(value);
  });

  it("documents roles, profiles, model availability, and operational limits", async () => {
    const { all } = await readPublicDocs();
    for (const value of [
      "Architect",
      "Auditor",
      "Visionary",
      "Focused",
      "Standard",
      "Full Council",
      "claude-opus-4-8",
      "gpt-5.5",
      "gemini-3.5-flash",
      "grok-4.3",
      "known",
      "verified",
      "no silent fallback"
    ]) expect(all).toContain(value);
    expect(all).toMatch(/Visionary[^.]*cannot approve/i);
    expect(all).toMatch(/context[^.]*disclos/i);
    expect(all).toMatch(/two audit rounds/i);
  });

  it("states the privacy, record, cost, security, and provider boundaries", async () => {
    const { all } = await readPublicDocs();
    expect(all).toMatch(/receipt-backed/i);
    expect(all).toMatch(/unowned[^.]*modified[^.]*retain/i);
    expect(all).toMatch(/redact/i);
    expect(all).toContain(".three-aimigos/runs/");
    expect(all).toMatch(/does not add telemetry/i);
    expect(all).toMatch(/does not host/i);
    expect(all).toMatch(/subscriptions, credits, or API charges/i);
    expect(all).toMatch(/not affiliated with Anthropic, OpenAI, Google, or xAI/i);
    expect(all).toMatch(/security vulnerabilit/i);
    expect(all).not.toMatch(/(?:API[_-]?KEY|TOKEN|PASSWORD)\s*=/i);
  });

  it("links the README to every public guide and cites real provider documentation", async () => {
    const { all, readme } = await readPublicDocs();
    for (const path of publicDocPaths.slice(1)) expect(readme).toContain(`](${path})`);
    for (const url of [
      "https://learn.chatgpt.com/docs/codex/cli",
      "https://code.claude.com/docs/en/installation",
      "https://geminicli.com/docs/get-started/installation/",
      "https://github.com/xai-org/grok-build"
    ]) expect(all).toContain(url);
  });

  it("does not revive legacy role or product branding", async () => {
    const { all } = await readPublicDocs();
    expect(all).not.toMatch(/three[- ]brain|Lead Developer|Governor|Creative/i);
  });

  it("uses the canonical display name without changing stable identifiers", async () => {
    const { all } = await readPublicDocs();

    expect(all).toContain("The Three AImigos");
    expect(all).not.toMatch(/Three AI\u004Digos|Three A\u0069migos/);
    for (const stable of ["the-three-aimigos", "three-aimigos", ".three-aimigos", "iambigd60/The-Three-AImigos"]) {
      expect(all).toContain(stable);
    }
  });

  it("documents the Windows PATH setup routes without overstating npm session updates", async () => {
    const { all } = await readPublicDocs();

    expect(all).toContain(". .\\scripts\\setup-path.ps1");
    expect(all).toContain("npm run setup:path");
    expect(all).toContain("does not update the calling PowerShell session");
    expect(all).toContain("Open a new PowerShell session");
  });
});
