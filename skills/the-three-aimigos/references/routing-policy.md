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
- **Focused:** a role is required. Invoke only that role with `three-aimigos start "<objective>" --whole-repository --role <role>`.
- **Standard:** never pass `--role`. Use `three-aimigos start "<objective>" --whole-repository`; the CLI invokes the Architect first, adds the Visionary only for declared capability needs, and adds the Auditor for material work.
- **Full Council:** never pass `--role`. Use `three-aimigos start "<objective>" --whole-repository`; the configured profile owns its calls and disclosure.

Every executable route uses `--whole-repository` because current provider command surfaces cannot enforce a narrower path manifest. The CLI emits its existing visible whole-repository disclosure before dispatch. Do not provide a `--path`-only recipe.

Every executable profile discloses expected provider/model calls before dispatch. Conditional follow-up calls are marked as conditional. Report the CLI's disclosure and normalized result; never invent or override expected calls.

## Visionary Capabilities

Map needs only to accepted flags:

- Current external information or source-finding: `--capability research`.
- Video, image, audio, or other media inspection: `--capability multimodal`.
- Large-document or extended-context analysis: `--capability long-context`.
- Deliberate option generation or competing approaches: `--capability alternatives`.

## Required Routes

- Keep the Auditor cross-provider by default. When configuration has reduced independence without an explicit recorded override, run `three-aimigos configure` and require confirmation before starting. Disclose reduced independence when an override exists.
- For accessible video or other media under Focused, put the media path in the objective and use `three-aimigos start "<objective naming the media path>" --whole-repository --role visionary --capability multimodal`. Under Standard, use `three-aimigos start "<objective naming the media path>" --whole-repository --capability multimodal`; do not add a role flag. Never claim to have watched or accessed inaccessible media.
- For a Focused review of code, security, authentication, release work, or another explicit review request, use `three-aimigos start "<objective>" --whole-repository --role auditor`. The Auditor remains read-only.
- For Standard material code, security, authentication, release work, or explicit review, use `three-aimigos start "<objective>" --whole-repository --material`. Do not add `--role`; the Standard profile invokes the Auditor for material work.
- Communicate exactly one Auditor verdict, `APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`, only when the actual CLI result contains an Auditor response. Do not require or report a final verdict before a real Auditor response is available.

## Failure Route

For an unavailable or inaccessible selection, apply the mandatory pre-start guard in `SKILL.md`. Keep recovery within its exact list and do not add provider or model command overrides here.

Stop when the provider retry or audit budget is exhausted. Preserve partial work and evidence, then present a recovery action rather than retrying indefinitely.

Never expose or store credentials in commands, configuration, diagnostics, or results.
