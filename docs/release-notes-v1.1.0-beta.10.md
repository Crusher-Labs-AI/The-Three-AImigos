# The Three AImigos 1.1.0-beta.10

`v1.1.0-beta.10` corrects four initialization and provider-health defects found while tracing the Windows setup failure.

## What changed

- Codex access-probe parsing now allows the observed non-fatal skill-budget diagnostic inside an otherwise successful turn. Other error items, a `turn.failed` event, missing `turn.completed`, missing response, non-exact response, or model substitution still fail closed.
- Isolated probe cleanup is best-effort with bounded retries so a Windows `EBUSY` cleanup error cannot replace an already verified result. Claude isolation now uses strict MCP configuration.
- Retired `gemini-2.5-pro` has been removed from the catalog. The recommended Visionary default is `gemini-3.5-flash`.
- Health-report sanitization preserves accurate provider rows and rejects only reports that claim healthier state than their underlying provider data supports.

## Configuration update required for Gemini 2.5 Pro

An existing `.three-aimigos/config.json` pinned to `gemini-2.5-pro` is rejected before provider calls. Run `three-aimigos configure` and select an active model for the affected role.

`Google Gemini: Unknown` in `three-aimigos doctor` is expected. Gemini CLI does not provide an authentication-status command, so Three AImigos does not present that status as authenticated.

## Install or update

From an authorized GitHub CLI session in a normal setup directory, not `C:\WINDOWS\System32`:

```powershell
gh release download v1.1.0-beta.10 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.10.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.10.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.10`. Verify the tarball against `SHA256SUMS.txt` before installation, then initialize from the target project:

```powershell
Set-Location "C:\path\to\your-project"
three-aimigos init
three-aimigos doctor
```

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.10/docs/quick-install.md).

## Verification scope

The four fixes merged before release hardening were verified end to end on Windows with Node.js 24.19.0, Codex CLI 0.147.0, Claude Code 2.1.232, and Gemini CLI 0.55.1. `three-aimigos init` saved a Full Council configuration using `gpt-5.6-sol`, `claude-fable-5`, and `gemini-3.5-flash`.

The health-report, retired-model, and Codex-diagnostic defects were also reproduced against a pristine beta 9 build before their fixes were applied. The final fail-closed parser hardening and cleanup regression coverage were verified with automated tests, package inspection, and isolated installation rather than additional live provider calls. Verification does not include a live `three-aimigos start`, so this release does not claim end-to-end workflow acceptance.
