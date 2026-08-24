# The Three AImigos 1.1.0-beta.12

`v1.1.0-beta.12` makes two common command mistakes actionable instead of reporting only `Error: command failed`.

## What changed

- Running `three-aimigos init` in a project that already has `.three-aimigos/config.json` now explains that the project is initialized and directs the user to `three-aimigos configure`.
- Running `three-aimigos start` without its required objective now prints `three-aimigos start "<objective>"` usage.
- Unexpected internal errors and errors raised after command execution begins remain generic so untrusted provider details are not exposed.

An `install --host all` result containing `Installed: none` and `Updated: none` is a successful no-op when every owned host skill is already current. It does not mean initialization failed.

Beta 11's configure correction remains in place: selecting Grok 4.6 without an installed xAI CLI preserves the existing configuration and directs the user back to `three-aimigos configure`.

## Codex compatibility notes

The one allowed non-fatal Codex skill-budget diagnostic remains an exact-string allowlist for the English prose observed from Codex CLI 0.147.0. Reworded, localized, or unknown error items fail closed until reviewed.

The `--output-last-message` receipt remains a consistency check for a complete JSONL turn. Missing or incomplete JSONL still fails verification: one exact response and a `turn.completed` event are required.

## Install or update

From an authorized GitHub CLI session in a normal setup directory, not `C:\WINDOWS\System32`:

```powershell
gh release download v1.1.0-beta.12 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.12.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.12.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.12`. Verify the tarball against `SHA256SUMS.txt` before installation.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.12/docs/quick-install.md).

## Correct command flow

For an existing initialized project:

```powershell
cd C:\Projects\postcrisp
three-aimigos configure
three-aimigos start "Review this project and identify the highest-risk issues"
```

Use `three-aimigos init` only when `.three-aimigos/config.json` does not yet exist.

## Verification scope

Beta 12 release verification covers the automated suite, dashboard browser checks, package inspection, checksum validation, and isolated installation. It does not include a live provider call, so it does not claim live multi-provider workflow acceptance.
