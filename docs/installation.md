# Installation

## Current release status

`v1.1.0-beta.16` is available as a private GitHub prerelease for authorized users. The source repository is currently a private repository, so anonymous downloads and general-public installation are unavailable. The npm package is not published. Do not treat a release manifest, host marketplace manifest, or direct URL as proof that a private asset is public.

For a start-to-finish Windows path, use the [Quick Install](quick-install.md). For macOS, use the [macOS Installation guide](mac-install.md).

## Requirements

Three AImigos requires Node.js 22 or later, npm, and Git. Check the local tools before installing:

```powershell
node --version
npm --version
git --version
```

On Windows 11, install missing prerequisites with:

```powershell
winget install OpenJS.NodeJS.LTS
winget install Git.Git
```

The orchestrator calls provider-owned command-line tools and relies on their local sign-in state. Before project initialization, install and authenticate at least three of these provider CLIs: Claude Code, Codex (ChatGPT), Gemini CLI, and Grok Build. Any usable three satisfy the initial provider preflight. After initialization, the required set comes from the project's role assignments, so Grok can replace Gemini or another unselected provider.

Each provider must be installed, available on `PATH`, and authenticated in the same operating-system environment where you run `three-aimigos`. The commands below may open a browser or interactive sign-in flow. Do not put API keys in `.three-aimigos/config.json`.

## Run the prerequisite check

After installing the release tarball, run:

```powershell
three-aimigos prerequisites
```

Contributors working from an authorized source checkout can change to that checkout and run the equivalent repository diagnostic. Do not run these source-build commands from the target project.

```powershell
Set-Location "C:\path\to\The-Three-AImigos"
npm ci
npm run prerequisites
```

The public CLI signature is:

```text
three-aimigos prerequisites [--json]
```

It checks Node.js 22+, Git, Claude Code, Codex, Gemini CLI, and Grok Build. Before initialization, any three usable provider CLIs satisfy the provider requirement. From an initialized project, it reads `.three-aimigos/config.json` and marks only the providers assigned to roles as required. The command only runs local version and sign-in-status checks, so it does not invoke a model or make a billable probe. Gemini CLI does not expose a separate safe authentication-status command, so the check asks you to run `gemini` once; `three-aimigos init` then requests confirmation before any potentially billable model-access probe.

## Install the provider CLIs

### Step 1: Install Codex for ChatGPT

Install the Codex CLI with npm, then run `codex` and complete its local sign-in flow:

```powershell
npm install -g @openai/codex
codex
```

Confirm it is available:

```powershell
codex --version
codex login status
```

Source: [OpenAI Codex CLI documentation](https://learn.chatgpt.com/docs/codex/cli).

### Step 2: Install Claude Code

The recommended native Windows route is:

```powershell
winget install Anthropic.ClaudeCode
claude
```

If `winget` is unavailable, first close every running Claude Code session. Then use the official PowerShell fallback:

```powershell
irm https://claude.ai/install.ps1 | iex
claude
```

After the fallback, close and reopen PowerShell, then verify `Get-Command claude`, `where.exe claude`, `claude --version`, and `claude auth status`. Installing over an active Claude Code process can leave command resolution pointing at the wrong copy.

On macOS, Linux, or WSL:

```bash
curl -fsSL https://claude.ai/install.sh | bash
claude
```

Complete Claude Code's local authentication flow, then confirm it is available:

```powershell
claude --version
claude auth status
```

Source: [Claude Code installation documentation](https://code.claude.com/docs/en/installation).

### Step 3: Install Gemini CLI

Install Gemini CLI, then run `gemini` to authenticate:

```powershell
npm install -g @google/gemini-cli
gemini
```

Confirm it is available after sign-in:

```powershell
gemini --version
```

Source: [Gemini CLI installation documentation](https://geminicli.com/docs/get-started/installation/).

Gemini CLI is the supported Google execution route. Google Antigravity detection is diagnostic only: the current runtime may report whether it is present, but Antigravity cannot be selected for a role or invoked by Three AImigos. It is never substituted for Gemini CLI.

### Step 4: Install Grok Build

On native Windows PowerShell, download the official installer to a local file, inspect it, run it, and then refresh the current terminal's `PATH`:

```powershell
$GrokInstaller = Join-Path $env:TEMP "grok-install.ps1"
Invoke-WebRequest -Uri "https://x.ai/cli/install.ps1" -OutFile $GrokInstaller
Get-Content -LiteralPath $GrokInstaller
& powershell.exe -NoProfile -ExecutionPolicy Bypass -File $GrokInstaller
Remove-Item -LiteralPath $GrokInstaller -Force

$GrokBin = Join-Path $HOME ".grok\bin"
if ((Test-Path -LiteralPath $GrokBin) -and (($env:Path -split ";") -notcontains $GrokBin)) {
  $env:Path = "$GrokBin;$env:Path"
}
Get-Command grok
where.exe grok
grok --version
grok login
grok models
```

The official installer persists `%USERPROFILE%\.grok\bin` on the user `PATH`; the `$env:Path` block makes that directory available to the current PowerShell session as well. After sign-in, `grok models` must report an authenticated state and list the exact model you intend to assign.

On macOS, Linux, or WSL:

```bash
curl -fsSL https://x.ai/cli/install.sh | bash
grok --version
grok login
grok models
```

xAI/Grok is a supported role provider in this release. A selected Grok role is verified with a potentially billable, read-only model probe after explicit approval; a successful login or model listing alone is not treated as model access. When Grok is assigned to a role it is required, and an unselected provider such as Gemini is optional. Missing provider access is never replaced silently. Source: [xAI Grok Build](https://github.com/xai-org/grok-build).

## Install the Three AImigos CLI

### Private GitHub prerelease

Authorized collaborators use an authenticated GitHub CLI session to download the tarball and checksum:

```powershell
winget install GitHub.cli
```

Close VS Code and every PowerShell window, then reopen VS Code and start a new PowerShell terminal. Verify that the refreshed PATH can find GitHub CLI before authentication or download:

```powershell
gh --version
gh auth login
gh auth status
gh release download v1.1.0-beta.16 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.16.tgz" --pattern "SHA256SUMS.txt"
```

Verify the tarball with `Get-FileHash -Algorithm SHA256` against its entry in `SHA256SUMS.txt`, then install the local file:

```powershell
npm install -g .\the-three-aimigos-1.1.0-beta.16.tgz
three-aimigos --version
```

The expected version is `1.1.0-beta.16`. The complete copy-and-run checksum block is in [Quick Install](quick-install.md#6-verify-the-sha-256-checksum).

### Future public routes

The direct public GitHub command works only after the repository is public:

```powershell
npm install -g https://github.com/iambigd60/The-Three-AImigos/releases/download/v1.1.0-beta.16/the-three-aimigos-1.1.0-beta.16.tgz
```

After the npm prerelease is published, install or update the `next` channel with:

```powershell
npm install -g the-three-aimigos@next
```

The npm command does not work until the package is published.

### Work from this repository now

Authorized collaborators can use an existing checkout. Run this block from the Three AImigos source checkout, not from the target project:

```powershell
Set-Location "C:\path\to\The-Three-AImigos"
npm ci
npm run build
npm link
three-aimigos prerequisites
three-aimigos --version
```

`npm link` is a development link to this checkout. Rebuild after source changes. It is not the future end-user installation route.

## Windows PATH setup

For a GitHub Release or future npm installation, locate the installed package and dot-source the packaged helper to update both the current PowerShell session and the persistent user PATH:

```powershell
$PackageRoot = Join-Path (npm root -g) "the-three-aimigos"
. (Join-Path $PackageRoot "scripts\setup-path.ps1")
Get-Command three-aimigos
where.exe three-aimigos
three-aimigos --version
```

Running the installed helper with `&` instead of dot-sourcing updates only the persistent user PATH. It does not update the calling PowerShell session, so open a new PowerShell session afterward.

From a repository checkout, run the persistent user-PATH setup command:

```powershell
npm run setup:path
```

This command runs through an npm child process, so it does not update the calling PowerShell session. Open a new PowerShell session after it completes.

To use newly found command directories in the current PowerShell session immediately, dot-source the helper instead:

```powershell
. .\scripts\setup-path.ps1
```

Both routes add only verified existing directories and leave unrelated PATH entries in their existing order.

## Install a host integration

The canonical and most reliable local route is the Three AImigos installer:

```text
three-aimigos install [--host codex|claude|gemini|all] [--dry-run]
```

Preview and then install one host:

```powershell
three-aimigos install --host codex --dry-run
three-aimigos install --host codex
```

The corresponding commands are:

```powershell
three-aimigos install --host claude
three-aimigos install --host gemini
three-aimigos install --host all
```

The default host is `all`. A clean Codex install reports fields in this form:

```text
Installed: codex
Updated: none
Unowned retained: none
Modified retained: none
Recovery retained: none
Dry run: none
```

The CLI copies the canonical skill to these local destinations:

| Host | Environment override | Default |
| --- | --- | --- |
| Codex | `$CODEX_HOME/skills/the-three-aimigos` | `~/.codex/skills/the-three-aimigos` |
| Claude Code | `$CLAUDE_CONFIG_DIR/skills/the-three-aimigos` | `~/.claude/skills/the-three-aimigos` |
| Gemini CLI | `$GEMINI_CLI_HOME/.gemini/skills/the-three-aimigos` | `~/.gemini/skills/the-three-aimigos` |

The installer owns only files listed in its receipt under the user's home directory. Unowned or modified destination files are retained, and the command reports that it did not replace or remove them. Recovery copies are also retained when a safe update or removal needs one.

### Activate and verify a local skill

The install command copies the skill but does not launch or restart a host. Keep the `three-aimigos` executable on `PATH`, then verify the host integration you installed.

**Codex**

1. Finish the current Codex session and start a new one so startup discovery sees the installed skill.
2. Confirm `SKILL.md` exists at the Codex destination reported by the installer, normally `~/.codex/skills/the-three-aimigos/SKILL.md`.
3. Ask Codex to use the `the-three-aimigos` skill for a concrete task. A recognized skill begins with the Three AImigos CLI status or initialization flow; it does not impersonate a role or call a provider directly.

**Claude Code**

1. Start Claude Code after installation. If `~/.claude/skills` was created after the current session began, restart that session.
2. Type `/the-three-aimigos` or use `/help` to confirm the standalone skill is discoverable.
3. Invoke `/the-three-aimigos` with an objective and confirm it routes through the `three-aimigos` CLI.

**Gemini CLI**

1. Start Gemini CLI after installation, or run `/skills reload` in the current interactive session.
2. Run `/skills list` and confirm `the-three-aimigos` appears.
3. Ask Gemini CLI to use the `the-three-aimigos` skill for a concrete task and confirm it routes through the `three-aimigos` CLI.

If discovery fails, confirm the installer-reported destination and environment override, confirm `three-aimigos --version` works in a new terminal, then reinstall with `--dry-run` before making changes.

Host discovery references: [OpenAI Codex skills](https://developers.openai.com/codex/skills), [Claude Code skills](https://code.claude.com/docs/en/slash-commands), and [Gemini CLI Agent Skills](https://geminicli.com/docs/cli/tutorials/skills-getting-started/).

## Host-native distribution after publication

Host-native mechanisms package or discover the skill, but users still need the `three-aimigos` executable.

### Claude marketplace

After the GitHub repository is public, run these slash commands inside Claude Code:

```text
/plugin marketplace add iambigd60/The-Three-AImigos
/plugin install the-three-aimigos@the-three-aimigos
```

Adding a marketplace only registers its catalog; the install command is the second required step. Until publication, this route is available only to accounts that can access the private repository.

Run `/reload-plugins` after installation, verify the plugin in `/plugin` or the skill in `/help`, and invoke it as `/the-three-aimigos:the-three-aimigos <objective>`. Marketplace plugin skills are namespaced; this differs from the standalone `/the-three-aimigos` skill installed by the Three AImigos CLI.

Source: [Claude Code plugin installation](https://code.claude.com/docs/en/discover-plugins).

### Gemini extension

Gemini CLI accepts a Git URL or local directory as the source:

```text
gemini extensions install <source>
```

After publication, the source can be the public GitHub repository. For an authorized local checkout today, use the checkout path only when intentionally testing Gemini's extension mechanism. Extension installation runs outside the interactive session. Restart Gemini CLI afterward, run `gemini extensions list` from the terminal or `/extensions list` interactively, and use `/skills list` to verify that `the-three-aimigos` is available.

Source: [Gemini CLI extensions](https://geminicli.com/docs/extensions/).

### Codex plugin surface

Codex has an app and marketplace plugin distribution surface. Until this project is published through a supported catalog, use the reliable local command:

```powershell
three-aimigos install --host codex
```

## Diagnose and initialize

Run the prerequisite check, then project diagnostics from the target project:

```text
three-aimigos prerequisites [--json]
three-aimigos doctor [--json]
```

Before project initialization, `doctor` may show `Three AImigos doctor: Action required` and `Configuration: unavailable`. That is a repairable state. Initialize interactively:

```text
three-aimigos init
```

The wizard reports local provider health, asks for role and profile choices, and discloses potential provider charges before an access probe. Probes run from a fresh temporary working directory, so the target repository's instructions, configuration, hooks, and plugins are not loaded. On Windows, a Codex probe can remain at verification for up to 120 seconds after the model responds while the process cleans up; do not cancel it. It writes `.three-aimigos/config.json` only after the selected assignments verify; an unavailable or unverified selection leaves initialization incomplete. A fully configured healthy project begins with:

```text
Three AImigos doctor: Healthy
Configuration: healthy
```

Use `three-aimigos doctor --json` for automation. Exit code `0` is healthy, `1` needs a repairable action, and `2` indicates invalid or unsafe configuration.

## Updates

For the private GitHub beta, download the replacement tarball and `SHA256SUMS.txt` with `gh release download ... --clobber`, verify the new hash, then run:

```powershell
npm install -g .\the-three-aimigos-1.1.0-beta.16.tgz
three-aimigos install --host all
three-aimigos --version
three-aimigos doctor
```

For a repository checkout, pull through your normal reviewed Git workflow, change to the Three AImigos source checkout, then run:

```powershell
Set-Location "C:\path\to\The-Three-AImigos"
npm ci
npm run build
three-aimigos install --host all
```

After npm publication, rerun `npm install -g the-three-aimigos@next`, then rerun the host installer so receipt-backed skill files match the CLI package. The npm package is not published for this private beta. Host-native installations follow their host's own update command and release channel.

## Uninstall

Preview removal first:

```text
three-aimigos uninstall [--dry-run] [--remove-project-config]
```

```powershell
three-aimigos uninstall --dry-run
three-aimigos uninstall
```

By default, uninstall removes only unchanged, receipt-backed host files and preserves `.three-aimigos/config.json`. Add `--remove-project-config` only from the intended project and only when that configuration should also be removed. Modified host files are retained.
