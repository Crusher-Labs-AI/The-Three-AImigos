import { readFile } from "node:fs/promises";

import { describe, expect, it } from "vitest";

const publicDocPaths = [
  "README.md",
  "docs/quick-install.md",
  "docs/installation.md",
  "docs/mac-install.md",
  "docs/usage.md",
  "docs/roles.md",
  "docs/model-catalog.md",
  "docs/security.md",
  "docs/troubleshooting.md",
  "docs/release-notes-v1.1.0-beta.17.md",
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
      "three-aimigos dashboard [--port <port>] [--no-open]",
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

  it("distinguishes private GitHub, future public GitHub, unpublished npm, CLI-host, and host-native routes", async () => {
    const { all } = await readPublicDocs();
    for (const value of [
      "npm install -g the-three-aimigos@next",
      "gh release download v1.1.0-beta.17",
      "the-three-aimigos-1.1.0-beta.17.tgz",
      "SHA256SUMS.txt",
      "https://github.com/iambigd60/The-Three-AImigos/releases/download/v1.1.0-beta.17/the-three-aimigos-1.1.0-beta.17.tgz",
      "three-aimigos install --host codex",
      "three-aimigos install --host claude",
      "three-aimigos install --host gemini",
      "/plugin marketplace add iambigd60/The-Three-AImigos",
      "/plugin install the-three-aimigos@the-three-aimigos",
      "gemini extensions install <source>"
    ]) expect(all).toContain(value);
    expect(all).toMatch(/private repository/i);
    expect(all).toMatch(/authorized (?:repository )?(?:users|collaborators)/i);
    expect(all).toMatch(/npm[^.]*not published/i);
    expect(all).toMatch(/direct public GitHub[^.]*only after the repository is public/i);
  });

  it("provides a Windows start-to-finish release install and lifecycle guide", async () => {
    const quickInstall = await readFile("docs/quick-install.md", "utf8");

    for (const value of [
      "winget install OpenJS.NodeJS.LTS",
      "winget install Git.Git",
      "npm install -g @openai/codex",
      "codex login",
      "codex login status",
      "winget install Anthropic.ClaudeCode",
      "claude auth login",
      "claude auth status",
      "npm install -g @google/gemini-cli",
      "npm root -g",
      "Get-FileHash -Algorithm SHA256",
      "Get-Command three-aimigos",
      "where.exe three-aimigos",
      "three-aimigos --version",
      "three-aimigos prerequisites",
      "three-aimigos install --host all",
      "three-aimigos init",
      "three-aimigos doctor",
      "three-aimigos status",
      "three-aimigos dashboard",
      "npm uninstall -g the-three-aimigos"
    ]) expect(quickInstall).toContain(value);

    expect(quickInstall).toMatch(/VS Code Terminal/i);
    expect(quickInstall).toContain('$SetupDirectory = Join-Path $HOME "ThreeAImigos-Setup"');
    expect(quickInstall).toContain("Set-Location $SetupDirectory");
    expect(quickInstall).toContain("Set-Location $ReleaseDirectory");
    expect(quickInstall).toMatch(/do not run[^.]*C:\\WINDOWS\\System32/i);
    expect(quickInstall).toMatch(/steps 2 through 4[^.]*setup directory/i);
    expect(quickInstall).toMatch(/steps 5 through 9[^.]*release directory/i);
    expect(quickInstall).toMatch(/steps 10 through 12[^.]*target project/i);
    expect(quickInstall).toMatch(/close every running Claude Code session/i);
    expect(quickInstall).toMatch(/fallback[\s\S]{0,300}irm https:\/\/claude\.ai\/install\.ps1 \| iex/i);
    expect(quickInstall).toMatch(/dot-source[^.]*current PowerShell session/i);
    expect(quickInstall).toMatch(/persistent user PATH/i);
    expect(quickInstall).toMatch(/Open a new PowerShell session/i);
    expect(quickInstall).toMatch(/second terminal/i);
    expect(quickInstall).toMatch(/second terminal[^.]*same target project/i);
    expect(quickInstall).not.toMatch(/Set-Location[^\r\n]*your-project[\s\S]{0,240}(?:npm ci|npm run build|npm link)/i);
  });

  it("keeps release links stable and restarts the terminal before GitHub authentication", async () => {
    const releaseNotes = await readFile("docs/release-notes-v1.1.0-beta.17.md", "utf8");
    const releaseLinks = [...releaseNotes.matchAll(/\[[^\]]+\]\(([^)]+)\)/g)]
      .map(match => match[1]);

    expect(releaseLinks).toEqual([
      "https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.17/docs/quick-install.md"
    ]);
    expect(releaseNotes).toContain("Structured-output redaction");
    expect(releaseNotes).toContain("--timeout-seconds <seconds>");
    expect(releaseNotes).toContain("not a software correctness audit");
    expect(releaseNotes).toContain("The npm package is not published");

    for (const path of ["docs/quick-install.md", "docs/installation.md"] as const) {
      const content = await readFile(path, "utf8");
      const installIndex = content.indexOf("winget install GitHub.cli");
      const restartIndex = content.indexOf("Close VS Code and every PowerShell window", installIndex);
      const versionIndex = content.indexOf("gh --version", restartIndex);
      const authIndex = content.indexOf("gh auth login", versionIndex);
      const downloadIndex = content.indexOf("gh release download", authIndex);

      expect(installIndex, `${path}: GitHub CLI install`).toBeGreaterThanOrEqual(0);
      expect(restartIndex, `${path}: terminal restart`).toBeGreaterThan(installIndex);
      expect(versionIndex, `${path}: GitHub CLI verification`).toBeGreaterThan(restartIndex);
      expect(authIndex, `${path}: GitHub authentication`).toBeGreaterThan(versionIndex);
      expect(downloadIndex, `${path}: release download`).toBeGreaterThan(authIndex);
    }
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

  it("documents that a Codex receipt corroborates completed JSONL instead of replacing it", async () => {
    const catalog = await readFile("docs/model-catalog.md", "utf8");

    expect(catalog).toMatch(/completed JSONL turn[^.]*post-turn Windows cleanup timeout[^.]*exact per-run[^.]*receipt[^.]*agrees/i);
    expect(catalog).toMatch(/missing or incomplete JSONL[^.]*always fails closed/i);
    expect(catalog).toMatch(/receipt[^.]*never replaces (?:the )?JSONL/i);
  });

  it("states the privacy, record, cost, security, and provider boundaries", async () => {
    const { all } = await readPublicDocs();
    expect(all).toMatch(/receipt-backed/i);
    expect(all).toMatch(/unowned[^.]*modified[^.]*retain/i);
    expect(all).toMatch(/redact/i);
    expect(all).toContain(".three-aimigos/runs/");
    expect(all).toMatch(/does not add telemetry/i);
    expect(all).toMatch(/does not host/i);
    expect(all).toMatch(/local-only/i);
    expect(all).toMatch(/read-only dashboard/i);
    expect(all).toMatch(/session key/i);
    expect(all).toMatch(/trust boundary[^.]*operating-system account/i);
    expect(all).toMatch(/same account[^.]*rename or replace project directories/i);
    for (const quality of ["exact", "partial estimate", "pending", "not reported"]) {
      expect(all).toContain(quality);
    }
    expect(all).toMatch(/subscriptions, credits, or API charges/i);
    expect(all).toMatch(/not affiliated with Anthropic, OpenAI, Google, or xAI/i);
    expect(all).toMatch(/security vulnerabilit/i);
    expect(all).not.toMatch(/(?:API[_-]?KEY|TOKEN|PASSWORD)\s*=/i);
  });

  it("documents provider-specific isolation and the remaining Gemini boundary", async () => {
    for (const path of ["README.md", "docs/model-catalog.md", "docs/security.md"] as const) {
      const content = await readFile(path, "utf8");
      expect(content, path).toContain("Claude suppresses setting sources and MCP servers");
      expect(content, path).toContain("Codex ignores user configuration and rules");
      expect(content, path).toContain("Grok runs verbatim without memory or MCP meta-tools");
      expect(content, path).toContain("Gemini CLI may still apply its user-level configuration");
    }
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
    expect(all).toContain('$PackageRoot = Join-Path (npm root -g) "the-three-aimigos"');
    expect(all).toContain('. (Join-Path $PackageRoot "scripts\\setup-path.ps1")');
    expect(all).toContain("does not update the calling PowerShell session");
    expect(all).toContain("Open a new PowerShell session");
  });
});
