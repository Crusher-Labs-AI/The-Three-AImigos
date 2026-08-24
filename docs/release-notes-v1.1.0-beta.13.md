# The Three AImigos 1.1.0-beta.13

`v1.1.0-beta.13` repairs the xAI integration exposed while configuring Grok 4.6. A failed check still preserves the existing project configuration and directs the user back to `three-aimigos configure`; the adapter now targets the current Grok CLI command and response shape.

## Corrected

- Parses the official human-readable `grok models` output and distinguishes authenticated, unauthenticated, malformed, and unavailable states.
- Verifies Grok access with an explicitly approved model call instead of treating model-list membership as account access.
- Invokes Grok Build through its headless `-p`, `-m`, and machine-readable streaming output surface.
- Requires the stream to identify the requested model, return matching final assistant text, and finish with one successful `end_turn` result. Model substitution and malformed or unsuccessful streams fail closed.
- Supports Grok as a read-only Visionary or Auditor with the native read-only sandbox and an explicit read-tool allowlist. A write-capable Architect uses Grok's headless approval surface and remains subject to the independent Auditor workflow.
- Reports authenticated xAI health when the CLI and local account are ready. Selecting Grok without the CLI now returns installation recovery while retaining the existing configuration.
- Derives required provider health from the configured Architect, Auditor, and Visionary assignments. An OpenAI + Anthropic + xAI lineup no longer fails for having no Google role, and an unavailable unselected provider no longer blocks the project.

## Installation guidance

The Windows guides now download the official xAI installer to a local file for review before execution, refresh `%USERPROFILE%\.grok\bin` in the active terminal, and verify:

```powershell
grok --version
grok login
grok models
```

The previous npm alternative was removed because it is not the current official distribution route. Grok remains optional until an xAI model is assigned to a role; after selection, `doctor` and `status` require it to be installed and healthy.

## Retained compatibility boundaries

The Codex probe retains beta 11's narrow compatibility rules. Its accepted skill-budget diagnostic is an exact allowlist tied to the prose emitted by Codex CLI 0.147.0. The `--output-last-message` file is a consistency receipt for a complete turn. Missing or incomplete JSONL must fail closed; the receipt cannot replace a missing response or a missing `turn.completed` event.

## Release status

- This is a private GitHub prerelease for authorized repository users.
- The assets are `the-three-aimigos-1.1.0-beta.13.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- No live xAI model call was made during release preparation because Grok Build is not installed on the release workstation. The adapter is covered by official-output fixtures and the complete automated verification suite; this beta is intended for an authenticated Grok user to exercise the live path.

## Install or update

```powershell
gh release download v1.1.0-beta.13 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.13.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.13.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.13`. Verify the tarball against `SHA256SUMS.txt` before installation.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.13/docs/quick-install.md).
