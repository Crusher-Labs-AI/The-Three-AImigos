# Quick Install for Windows

This guide installs The Three AImigos `v1.1.0-beta.1` from a GitHub Release in Windows 11 PowerShell or the VS Code Terminal. The repository is currently private. Only authorized collaborators can download the prerelease, and they must use an authenticated GitHub CLI session. The npm package `the-three-aimigos@next` is not published.

## What you need

- Windows 11 with PowerShell or the VS Code Terminal.
- Node.js 22 or later and npm.
- Git.
- GitHub CLI only for downloading this private release.
- Authenticated Claude Code, Codex, and Gemini CLI installations. All three are required by the current runtime.
- Grok Build is optional and does not replace a required core provider.

Provider commands may use subscriptions, credits, or API charges. Installation and `three-aimigos prerequisites` do not invoke models. The interactive `init` flow warns before any model access probe.

## 1. Open the VS Code Terminal

In VS Code, select **Terminal > New Terminal** and confirm the profile is PowerShell. Run each command in this guide in that terminal unless a step tells you to open a second terminal.

## 2. Install Node.js and Git

Install the current Node.js long-term support release and Git:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

Close and reopen VS Code so its terminal receives the updated PATH, then verify:

```powershell
node --version
npm --version
git --version
```

Node must report version 22 or later.

## 3. Install and authenticate the three core provider CLIs

### Codex

```powershell
npm install -g @openai/codex
codex --version
codex
codex login status
```

Complete the browser or interactive sign-in opened by `codex`. Official instructions: [OpenAI Codex CLI](https://learn.chatgpt.com/docs/codex/cli).

### Claude Code

The recommended Windows installation is:

```powershell
winget install Anthropic.ClaudeCode
claude --version
claude
claude auth status
```

Fallback only: if the supported `winget` route is unavailable, close every running Claude Code session before using `irm https://claude.ai/install.ps1 | iex`:

```powershell
irm https://claude.ai/install.ps1 | iex
```

After the fallback installer finishes, close and reopen the terminal. Verify `Get-Command claude`, `where.exe claude`, `claude --version`, and `claude auth status` before continuing. Do not run the installer over an active Claude Code process. Official instructions: [Claude Code installation](https://code.claude.com/docs/en/installation).

For macOS, Linux, or WSL, the official alternative remains:

```bash
curl -fsSL https://claude.ai/install.sh | bash
```

### Gemini CLI

```powershell
npm install -g @google/gemini-cli
gemini --version
gemini
```

Complete Gemini's interactive sign-in. Gemini CLI does not expose a separate non-billable authentication status command. Official instructions: [Gemini CLI installation](https://geminicli.com/docs/get-started/installation/).

### Optional Grok Build

Grok is optional in this beta:

```powershell
irm https://x.ai/cli/install.ps1 | iex
grok --version
grok
```

The official npm alternative is `npm install -g @xai-official/grok`. Official instructions: [xAI Grok Build](https://github.com/xai-org/grok-build).

## 4. Install GitHub CLI for this private release

This step is required only while the repository and release are private:

```powershell
winget install GitHub.cli
```

Close VS Code and every PowerShell window so the newly installed GitHub CLI is added to the next terminal's PATH. Reopen VS Code, start a new PowerShell terminal, and verify the command before signing in:

```powershell
gh --version
gh auth login
gh auth status
```

Sign in with a GitHub account that has access to `iambigd60/The-Three-AImigos`.

## 5. Download the release and checksum

Create a clean download directory and fetch both release assets:

```powershell
$ReleaseVersion = "v1.1.0-beta.1"
$ReleaseDirectory = Join-Path $env:TEMP "the-three-aimigos-$ReleaseVersion"
New-Item -ItemType Directory -Force -Path $ReleaseDirectory | Out-Null

gh release download v1.1.0-beta.1 `
  --repo iambigd60/The-Three-AImigos `
  --pattern "the-three-aimigos-1.1.0-beta.1.tgz" `
  --pattern "SHA256SUMS.txt" `
  --dir $ReleaseDirectory `
  --clobber
```

If GitHub reports that the release cannot be found, confirm `gh auth status` and ask the repository owner to grant access. A private release cannot be downloaded anonymously.

## 6. Verify the SHA-256 checksum

Do not install an asset whose hash differs from the release checksum:

```powershell
$Tarball = Join-Path $ReleaseDirectory "the-three-aimigos-1.1.0-beta.1.tgz"
$ChecksumPath = Join-Path $ReleaseDirectory "SHA256SUMS.txt"
$ChecksumLine = Get-Content -LiteralPath $ChecksumPath |
  Where-Object { $_ -match "the-three-aimigos-1.1.0-beta.1.tgz" } |
  Select-Object -First 1

if ([string]::IsNullOrWhiteSpace($ChecksumLine)) {
  throw "The release checksum does not list the Three AImigos tarball."
}

$ExpectedHash = ($ChecksumLine -split "\s+")[0].ToUpperInvariant()
$ActualHash = (Get-FileHash -Algorithm SHA256 -LiteralPath $Tarball).Hash.ToUpperInvariant()

if ($ActualHash -ne $ExpectedHash) {
  throw "Checksum mismatch. Do not install this file."
}

Write-Host "Checksum verified: $ActualHash"
```

## 7. Install The Three AImigos

Install the verified local tarball globally:

```powershell
npm install -g $Tarball
three-aimigos --version
```

The expected version is `1.1.0-beta.1`.

The direct public GitHub command works only after the repository is public. It does not provide anonymous access while the repository is private:

```powershell
npm install -g https://github.com/iambigd60/The-Three-AImigos/releases/download/v1.1.0-beta.1/the-three-aimigos-1.1.0-beta.1.tgz
```

The future npm command remains unavailable until an npm release is published:

```powershell
npm install -g the-three-aimigos@next
```

## 8. Repair PATH when a command is not found

First locate the installed package and dot-source its packaged helper to update the current PowerShell session and the persistent user PATH:

```powershell
$PackageRoot = Join-Path (npm root -g) "the-three-aimigos"
. (Join-Path $PackageRoot "scripts\setup-path.ps1")
```

To update only the persistent user PATH from a child PowerShell process, run:

```powershell
& (Join-Path $PackageRoot "scripts\setup-path.ps1")
```

That second form does not update the calling PowerShell session. Open a new PowerShell session afterward. The helper adds only verified existing directories for Node, npm, Git, Claude, Codex, Gemini, The Three AImigos, and the standard user binary directory.

Verify command discovery:

```powershell
Get-Command three-aimigos
where.exe three-aimigos
three-aimigos --version
```

## 9. Check prerequisites and install host integrations

These checks do not invoke provider models:

```powershell
three-aimigos prerequisites
three-aimigos install --host all --dry-run
three-aimigos install --host all
```

The installer uses receipts, refuses to replace unowned or locally modified skill files, and reports any retained files. It installs the shared skill under the active Codex, Claude Code, and Gemini CLI user locations.

Restart or reload each host after installation:

- Codex: finish the current session and start a new one.
- Claude Code: restart the session, then use `/help` or `/the-three-aimigos`.
- Gemini CLI: restart it, or run `/skills reload` and then `/skills list`.

## 10. Initialize a target project

Change to the project where you want to use The Three AImigos. These commands belong in the target project; do not run `npm ci`, `npm run build`, or `npm link` there for The Three AImigos.

```powershell
Set-Location "C:\path\to\your-project"
three-aimigos init
three-aimigos doctor
three-aimigos status
```

The `init` wizard lets you choose Focused, Standard, or Full Council and assign available providers/models. It writes `.three-aimigos/config.json` only after the selected assignments verify. There is no silent fallback.

## 11. Open the local dashboard

From the target project, start the dashboard in the first terminal:

```powershell
three-aimigos dashboard
```

The dashboard stays attached to that terminal until you press `Ctrl+C`. Keep it running and use a second terminal in the same target project for workflows. `--no-open` suppresses automatic browser opening, and `--port <port>` requests a specific loopback port.

The dashboard is local-only, session-key protected, and read-only. It binds to loopback, does not add telemetry, does not host your work, and does not call providers. Token labels mean:

Live Run and Run History data require `summary` or `full` retention. Choosing `none` disables both dashboard snapshots and run records while leaving workflows, Provider Health, and Configuration available.

- **exact:** every counted invocation supplied exact structured usage.
- **partial estimate:** all invocation totals are covered, but at least one total was estimated from visible text.
- **pending:** the active workflow has not finished reporting usage.
- **not reported:** one or more invocations did not provide trustworthy token totals; coverage shows how many calls were counted.

## 12. Start a workflow from the second terminal

Executable workflows currently require `--whole-repository`. Path-only starts fail closed before provider calls. Use explicit acceptance criteria for work whose outcome must be judged.

### Focused

Configure the Focused profile and select one role:

```powershell
three-aimigos start "Review the authentication flow for defects" --whole-repository --role auditor --acceptance "Report concrete file and line evidence"
```

### Standard

Configure the Standard profile and omit `--role`:

```powershell
three-aimigos start "Implement the approved release fix" --whole-repository --material --acceptance "npm run verify passes"
```

### Full Council

Configure Full Council and let all three roles coordinate:

```powershell
three-aimigos start "Plan, implement, and independently review the release hardening" --whole-repository --material --acceptance "All verification passes"
```

## Update this beta

Download the replacement release assets with `gh release download ... --clobber`, verify the new checksum, and install the new tarball with `npm install -g $Tarball`. Then refresh the receipt-backed host copies:

```powershell
three-aimigos install --host all
three-aimigos --version
three-aimigos doctor
```

When npm publication begins, `npm install -g the-three-aimigos@next` will become the prerelease update route. It is not available for this private beta.

## Uninstall

Run the host cleanup from a target project only if you intend to affect that project's configuration:

```powershell
three-aimigos uninstall --dry-run
three-aimigos uninstall
npm uninstall -g the-three-aimigos
```

Project configuration is preserved by default. Use `three-aimigos uninstall --dry-run --remove-project-config` first if you intend to remove it. Modified or unowned host files are retained.

## Troubleshooting

- `gh release download` fails: run `gh auth status` and confirm the signed-in account is an authorized collaborator.
- `three-aimigos` is not found: repeat the packaged PATH helper in step 8, then open a new terminal.
- A provider is missing or signed out: run `three-aimigos prerequisites`, repair the named provider, and rerun it.
- A host cannot see the skill: rerun `three-aimigos install --host all`, then restart or reload the host.
- `doctor` reports unavailable configuration: run `three-aimigos init` from the intended project root.
- Dashboard does not open: run `three-aimigos dashboard --no-open`, copy the keyed loopback URL printed by the command, and open it in a local browser.

See [Installation](installation.md), [Usage](usage.md), [Security and privacy](security.md), and [Troubleshooting](troubleshooting.md) for the full reference.
