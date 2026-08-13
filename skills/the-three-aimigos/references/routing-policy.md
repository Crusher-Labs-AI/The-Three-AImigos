# Routing Policy

## CLI Boundary

Use only the product CLI. Its command surface is:

- `three-aimigos install`
- `three-aimigos init`
- `three-aimigos configure`
- `three-aimigos doctor`
- `three-aimigos models refresh`
- `three-aimigos start`
- `three-aimigos status`
- `three-aimigos uninstall`

Do not reproduce provider selection, model catalogs, process execution, retries, or audit loops outside the CLI.

## Start Decision

- **Unconfigured:** run `three-aimigos init` before project work. Continue only after initialization succeeds.
- **Configured:** inspect `three-aimigos status` and obey the configured profile.
- **Focused:** invoke only the selected role with `three-aimigos start "<objective>" --role <role>`.
- **Standard:** use `three-aimigos start "<objective>"` and add only relevant paths, acceptance criteria, capabilities, or `--material`.
- **Full Council:** use the configured Full Council profile. Before a broad, whole-repository, or Full Council run, show the configured provider/model for each invoked role, shared context paths, and expected provider calls. Use `--whole-repository` only when the task requires it.

## Required Routes

- Keep the Auditor cross-provider by default. When configuration has reduced independence without an explicit recorded override, run `three-aimigos configure` and require confirmation before starting. Disclose reduced independence when an override exists.
- For accessible video or other media, identify the media path and invoke `three-aimigos start "<objective>" --path "<media path>" --capability "<media capability>" --role visionary`. Never claim to have watched or accessed inaccessible media.
- For material code, security, authentication, release work, or an explicit review request, ensure Auditor review through the CLI. For implementation, invoke `three-aimigos start "<objective>" --path "<path>" --acceptance "<criterion>" --material`. For review-only work, use `--role auditor`. Communicate exactly one verdict: `APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`.

## Failure Route

Before `three-aimigos start`, if the selected provider or model is unavailable or inaccessible, do not invoke `three-aimigos start`. Do not invent a provider or model override. Present one of exactly: `three-aimigos doctor`; `three-aimigos models refresh`; `three-aimigos configure`; or stop. Start only after configuration is usable. No silent fallback.

Stop when the provider retry or audit budget is exhausted. Preserve partial work and evidence, then present a recovery action rather than retrying indefinitely.

Never expose or store credentials in commands, configuration, diagnostics, or results.
