# Troubleshooting

Start with text diagnostics:

```powershell
three-aimigos doctor
```

For automation or a support attachment that has been reviewed for sensitivity:

```powershell
three-aimigos doctor --json
three-aimigos status --json
```

Both commands sanitize their output. Do not attach run records or provider output without reviewing them.

## `three-aimigos` is not found

The npm package is not published and the source repository is private. Authorized collaborators should download `the-three-aimigos-1.1.0-beta.16.tgz` and `SHA256SUMS.txt` with `gh release download v1.1.0-beta.16`, verify the hash, and install the local tarball as described in [Quick Install](quick-install.md).

If installation succeeded but command discovery fails, use the helper packaged with the installed release:

```powershell
$PackageRoot = Join-Path (npm root -g) "the-three-aimigos"
. (Join-Path $PackageRoot "scripts\setup-path.ps1")
Get-Command three-aimigos
where.exe three-aimigos
three-aimigos --version
```

Dot-sourcing updates the current PowerShell session and the persistent user PATH. Running the helper with `&` does not update the calling PowerShell session; open a new PowerShell session afterward. The direct public GitHub asset URL works only after the repository is public, and `npm install -g the-three-aimigos@next` remains unavailable until npm publication.

Contributors using an authorized source checkout should build and link from that checkout, not from the target project:

```powershell
Set-Location "C:\path\to\The-Three-AImigos"
npm ci
npm run build
npm link
three-aimigos --version
```

## Configuration is unavailable

Run from the intended project root:

```powershell
three-aimigos init
three-aimigos doctor
```

If configuration is invalid or unsafe, do not hand-edit around schema errors. Use `three-aimigos configure`, restore a reviewed project configuration, or stop and investigate the file and path ownership.

## A provider needs installation or authentication

Follow the recovery line from `doctor`, use the provider's official installation instructions, complete sign-in in that provider CLI, and rerun `three-aimigos doctor`. Three AImigos cannot supply missing account access and does not store provider credentials.

See [Installation](installation.md) for Claude Code, Codex, Gemini CLI, and Grok Build prerequisites. A provider is required when it is assigned to a role; configure another intentional role assignment rather than assuming unavailable access can be replaced silently.

For `Model access could not be verified for Grok ... (xai)`, run these checks in the same terminal and project environment:

```powershell
Get-Command grok
where.exe grok
grok --version
grok login
grok models
```

If `Get-Command grok` fails after installation, add `%USERPROFILE%\.grok\bin` to the current `PATH` as shown in [Installation](installation.md#step-4-install-grok-build), or reopen VS Code. If `grok models` does not show an authenticated state and the exact selected model, choose another model or complete the xAI setup before rerunning `three-aimigos configure`. A failed configure attempt leaves the existing project configuration unchanged.

## Claude loads an older Three AImigos router

The packaged skill belongs at `~/.claude/skills/the-three-aimigos/SKILL.md`. An earlier hand-installed `~/.claude/skills/three-aimigos/` folder can compete for the same requests and may contain obsolete direct-provider commands or model IDs. Inspect that unowned folder before changing it. To disable it reversibly, rename it to `three-aimigos.legacy.disabled`, restart Claude Code, and confirm the canonical `the-three-aimigos` skill is active. The installer intentionally does not delete or overwrite unowned skills.

## A model is `known`, not `verified`

`known` means the identifier has a trusted source, not that the current account can use it. First refresh without calls:

```powershell
three-aimigos models refresh
```

If exact access must be tested and the potential charge is acceptable:

```powershell
three-aimigos models refresh --allow-probe
```

A failed probe remains unavailable. There is no silent fallback. Run `three-aimigos configure` to choose a different explicit assignment.

On Windows, Codex can finish a probe while its process remains alive during cleanup. The Codex probe window is 120 seconds. Version `1.1.0-beta.8` verifies an exact temporary final-message receipt after that cleanup window rather than treating the lingering process as a model-access denial. Do not cancel the command while it is waiting.

Version `1.1.0-beta.9` accepts Claude Code's valid JSON success envelope when it omits the optional top-level model field and verifies the selected model through `modelUsage`. If any selected model still cannot be verified, `init` now names that model and provider in the error while continuing to withhold the configuration file.

Version `1.1.0-beta.10` accepts the observed non-fatal Codex skill-budget diagnostic only when the turn still completes with the exact expected response and selected-model evidence. Other error items, genuine stream failures, missing completion, missing responses, and model substitution still fail closed. Probe cleanup is best-effort so a Windows file-lock cleanup error cannot replace a verified result.

Version `1.1.0-beta.11` reports the selected model and a command-specific recovery instruction when `init` or `configure` verification is declined or fails. The previous project configuration remains unchanged after a failed `configure` attempt.

Version `1.1.0-beta.12` reports that an existing project should use `three-aimigos configure` when `init` is rerun, and prints the required `three-aimigos start "<objective>"` syntax when the objective is omitted.

Gemini 2.5 Pro has been retired from the catalog. If `.three-aimigos/config.json` is pinned to `gemini-2.5-pro`, run `three-aimigos configure` and select an active model for the affected role. `Google Gemini: Unknown` in `doctor` is expected because Gemini CLI does not provide an authentication-status command.

The `--allow-probe` result is transient. It is not written as persistent verification and does not configure any role, so a successful refresh does not replace `three-aimigos init` or `three-aimigos configure`.

## Google Antigravity is detected

Antigravity detection is informational in the current runtime. It cannot be selected for a role or invoked by Three AImigos. Configure Gemini CLI for supported Google execution, or choose another supported provider intentionally, then run `three-aimigos doctor`. Antigravity is never substituted automatically.

## An installed host cannot find the skill

First confirm `three-aimigos --version` works and that `SKILL.md` exists at the destination reported by `three-aimigos install`. Then use the host-specific refresh path: start a new Codex session, use `/the-three-aimigos` or `/help` in Claude Code, or run `/skills reload` followed by `/skills list` in Gemini CLI. Marketplace-installed Claude plugins use `/the-three-aimigos:the-three-aimigos`; Gemini extensions require a CLI restart and can be checked with `gemini extensions list`.

## The dashboard does not open

Start it without automatic browser launch:

```powershell
three-aimigos dashboard --no-open
```

Open the complete keyed loopback URL printed by the command. The session key is required; a copied URL without its query string is rejected. If the selected port is busy, omit `--port` to let the operating system choose an available loopback port.

The read-only dashboard stays attached to its terminal. Keep it running and use a second terminal for `three-aimigos start`. Stop the server with `Ctrl+C`. The dashboard is local-only, does not add telemetry, does not host your work, and does not invoke providers.

If tokens show **pending**, the workflow is still running. **not reported** means one or more provider calls did not return trustworthy totals. **partial estimate** includes an estimated count. **exact** applies only when all covered invocations reported exact structured usage. These labels are intentionally not converted to zero.

## Start reports a path scope limitation or permission denied

`--whole-repository` is currently required for executable provider workflows. The CLI keeps `--path <path>` in its future-compatible interface, but path-only starts fail closed before provider calls because configured provider command surfaces cannot enforce a narrow manifest.

An executable request must explicitly disclose repository scope:

```powershell
three-aimigos start "Inspect the project" --whole-repository
```

This is a current limitation, not a reason to broaden a request that should remain narrow. Do not add `--whole-repository` merely to bypass a path error. Links, traversal, inaccessible files, or a whole-repository request without the flag are also rejected.

## Media could not be analyzed

Confirm that the media exists, is within permitted context, and is supported by the configured provider command surface. Naming a missing or inaccessible file does not make it available. The tool must not claim that it watched or inspected media it could not access.

## A workflow timed out, failed, or returned malformed output

The result includes a state and recovery actions such as `retry`, `authenticate`, `choose-model`, `reconfigure-role`, or `stop`. Repair the named condition before rerunning. Current starts do not spend an automatic provider retry budget, and no failure is repaired by silently changing provider or model.

Material correction is limited to two audit rounds. If the result is `user-decision-required` or `blocked`, review the Auditor evidence and decide whether to change the objective, acceptance criteria, context, configuration, or implementation.

## Install retained a destination

Output such as `Unowned retained: codex` means a same-name path was not created by this install receipt. `Modified retained: codex` means a receipt-backed file no longer matches its recorded hash. The installer intentionally leaves both in place.

Inspect the destination and compare it with the canonical skill. Move or resolve the conflict yourself, then rerun a dry run:

```powershell
three-aimigos install --host codex --dry-run
```

Do not delete recovery artifacts until the related install or uninstall is understood.

## Uninstall preserved project data

That is the default. Preview explicit project configuration removal from the intended project root:

```powershell
three-aimigos uninstall --dry-run --remove-project-config
```

Only run the non-dry command when the project configuration should be removed. Modified host files remain retained.
