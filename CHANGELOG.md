# Changelog

All notable project changes will be recorded here.

## [1.1.0-beta.17] - 2026-09-06

- Added allowlisted, privacy-safe provider diagnostics with deterministic persistence for actionable recovery.
- Hardened OpenAI, Anthropic, Gemini, and xAI adapter and prerequisite validation.
- Fixed structured-output redaction and OpenAI receipt comparison so credential masking does not corrupt valid JSON or create false mismatches.
- Exposed safe failure causes and recovery advice in normal CLI output, including when run retention is disabled.
- Added a five-minute per-provider-call timeout and the explicit `--timeout-seconds` override.
- Classified Gemini quota, authentication, trust, model, outage, and transport failures without silently substituting a model.
- Removed Google Antigravity; Gemini CLI remains the Google provider. Explicit role/model selection is preserved.
- Updated the package, plugin manifests, Windows/macOS install guides, and release tests to beta.17.
- This is a private GitHub prerelease; npm remains unpublished. The beta.16 asset and checksum remain unchanged.
- See [release notes](docs/release-notes-v1.1.0-beta.17.md) for verification evidence and remaining limits.

## [1.1.0-beta.16] - 2026-08-18

### Corrected

- Made the pre-initialization prerequisite policy an explicit three-of-four provider quorum across Claude Code, Codex, Gemini CLI, and Grok Build.
- Derived initialized-project prerequisites from configured role providers, preserved that lineup during unsafe diagnostics, and prevented optional provider failures from blocking healthy projects.
- Bound prerequisite requirement metadata to internally produced reports so altered modes, provider sets, flags, and states fail closed during presentation.
- Distinguished approved council perspectives from explicit Auditor disagreement while enforcing role-specific, corroborated council verdicts.
- Added Grok discovery and `%USERPROFILE%\.grok\bin` to the non-destructive Windows PATH helper.

### Compatibility

- Advanced `three-aimigos prerequisites --json` to schema version 2 with an explicit `providerRequirement` bootstrap quorum or configured provider set.

### Verification

- TypeScript typecheck, ESLint, production build, and all 679 automated tests passed across 33 test files.
- Live non-billable prerequisite checks passed in both bootstrap mode and a configured Anthropic/OpenAI/xAI project.
- Independent read-only review approved the implementation for beta.16 release preparation.

### Release status

- `v1.1.0-beta.16` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.16.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.16.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.15] - 2026-08-17

### Corrected

- Accepted successful Codex turns containing recognized non-fatal diagnostic families while continuing to reject unknown or malformed error items, top-level failures, failed turns, malformed output, receipt mismatches, and model substitution or rerouting signals.
- Removed Grok's native `--json-schema` mode after live tool-using probes showed it could return schema-valid placeholder values; Grok terminal JSON is now validated by the existing strict workflow schema instead.
- Isolated Claude workflow calls from setting sources and MCP servers with explicit role-appropriate tool allowlists.
- Isolated Codex workflow calls from user configuration and repository rules.
- Ran Grok workflow calls in verbatim, no-memory mode with MCP meta-tools denied while retaining role-specific built-in tools and sandbox boundaries.

### Verification

- TypeScript typecheck, ESLint, production build, and all 669 automated tests passed across 33 test files.
- A disposable live Full Council run completed 5 of 5 dispatched calls across Claude Fable 5, GPT-5.6 Sol, and Grok 4.6 with no provider failures and an `APPROVED` final verdict.

### Release status

- `v1.1.0-beta.15` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.15.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.15.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.14] - 2026-08-17

### Corrected

- Added an explicit JSON-only response contract and matching schema to every role invocation instead of sending providers a bare request object.
- Enforced structured output through Claude's `--json-schema`, Codex's `--output-schema`, and Grok's `--json-schema` command surfaces.
- Read Claude and Grok's validated `structured_output` payloads instead of their companion prose fields, including Grok structured-only responses.
- Restored a production Codex final-message receipt and accepted normal progress messages while continuing to fail closed on errors, reroutes, model substitution, malformed streams, and receipt mismatches.
- Matched the advertised non-whitespace response constraints to the strict runtime parser.

### Host behavior

- Stopped hosts from inferring individual role success from host activity or asking users to waive a partial council after a stopped workflow.

### Release status

- `v1.1.0-beta.14` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.14.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.14.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.13] - 2026-08-17

### Corrected

- Replaced the obsolete xAI JSON model-list parser and stdin invocation with the current Grok Build model listing, headless command, and machine-readable streaming result.
- Added exact xAI authentication detection and an approved billable probe that verifies the requested Grok model rather than treating model-list membership as account access.
- Enabled read-only Grok roles with a native read-only sandbox and explicit read-tool allowlist while retaining write-capable Architect execution.
- Failed closed on model substitution, malformed streams, unsuccessful terminal results, mismatched final text, and unsupported CLI command surfaces.
- Derived required provider health from configured role assignments so xAI is required when Grok is selected, no-Google lineups remain valid, and unavailable unselected providers do not block the project.

### Documentation

- Replaced the unsupported xAI npm alternative with the official installer and a download-inspect-run Windows flow.
- Added current-session and persistent `%USERPROFILE%\.grok\bin` PATH guidance plus explicit `grok login` and `grok models` checks.

### Release status

- `v1.1.0-beta.13` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.13.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.13.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.12] - 2026-08-17

### Corrected

- Replaced the generic `Error: command failed` shown when `init` is rerun in an initialized project with guidance to use `three-aimigos configure`.
- Replaced the generic failure shown by a bare `three-aimigos start` command with the required `three-aimigos start "<objective>"` syntax.
- Kept unexpected internal and post-action errors generic so provider output and sensitive details are not exposed.

### Release status

- `v1.1.0-beta.12` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.12.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.12.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.11] - 2026-08-17

### Corrected

- Reported the selected model, provider, and command-specific recovery when an approved `configure` model probe cannot be verified instead of collapsing to `Error: command failed`.
- Reported a declined `init` or `configure` probe as an explicit user decision, without invoking the model or changing existing project configuration.

### Clarified

- Documented that the accepted Codex skill-budget diagnostic is an exact allowlist tied to the prose emitted by Codex CLI 0.147.0. Reworded, localized, or unknown error items fail closed until reviewed.
- Documented that `--output-last-message` remains a consistency receipt for a complete JSONL turn but cannot replace a missing `turn.completed` event or missing response.

### Release status

- `v1.1.0-beta.11` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.11.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.11.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.10] - 2026-08-16

### Corrected

- Accepted the observed non-fatal Codex skill-budget diagnostic inside an otherwise successful access-probe turn while preserving fail-closed handling for other error items, `turn.failed`, missing completion, missing responses, and model substitution.
- Made isolated probe cleanup best-effort with bounded retries so a Windows `EBUSY` cleanup error cannot discard an already verified result, and enabled strict MCP isolation for Claude probes.
- Removed retired `gemini-2.5-pro` from the model catalog and made `gemini-3.5-flash` the recommended Visionary default.
- Preserved accurate provider health rows and discarded only injected reports that claim healthier state than their underlying data supports.

### Breaking change

- Existing `.three-aimigos/config.json` files pinned to `gemini-2.5-pro` are now rejected before provider calls. Run `three-aimigos configure` and select an active model for the affected role.

### Release status

- `v1.1.0-beta.10` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.10.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.10.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.9] - 2026-08-16

### Corrected

- Accepted Claude Code's valid JSON success envelope when it omits a top-level `model` field, while requiring the selected model to appear in Claude Code 2.1.232's `modelUsage` evidence.
- Preserved fail-closed handling when Claude Code explicitly reports a different model, `modelUsage` omits the selected model, model evidence is absent, or the probe response is not exactly `OK`.
- Added the selected model and provider to `init` verification failures without exposing provider output or credentials.

### Release status

- `v1.1.0-beta.9` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.9.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.9.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.8] - 2026-08-16

### Corrected

- Added Codex's dedicated `--output-last-message` receipt to isolated access probes after beta 7 showed that a successful Windows Codex turn could finish in seconds while the process remained alive through the 120-second cleanup timeout.
- Allowed an exact receipt to corroborate empty or syntactically valid but incomplete JSONL after forced cleanup, without weakening normal workflow process handling.
- Kept cancellation, fatal events, syntactically malformed JSONL, invalid event ordering, duplicate or conflicting agent messages, model mismatches, and non-exact receipts unavailable.
- Used one unique receipt path per concurrent probe and removed the receipt after validation.

### Release status

- `v1.1.0-beta.8` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.8.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.8.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.7] - 2026-08-16

### Corrected

- Made a clean Codex `turn.completed` event with an exact `OK` response authoritative for isolated model-access verification, even when Codex later times out or exits nonzero during process cleanup.
- Kept cancellation, malformed output, provider errors, model mismatches, and non-exact responses unavailable, and retained strict process-exit handling for normal workflows.
- Added `--ignore-user-config` and `--ignore-rules` to isolated Codex access probes so user-level MCP, hook, rule, and reasoning settings cannot contaminate the check.
- Increased the Codex access-probe window to 120 seconds.

### Release status

- `v1.1.0-beta.7` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.7.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.7.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.6] - 2026-08-16

### Corrected

- Accepted a clean Codex `turn.completed` result when the Windows Codex process lingers past the verification timeout after already returning its final response.
- Preserved fail-closed handling for cancellations, malformed event streams, provider errors, incomplete turns, and ordinary nonzero process exits.
- Added a regression test matching Codex CLI `0.147.0` with `gpt-5.6-sol` on Windows.

### Release status

- `v1.1.0-beta.6` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.6.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.6.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.5] - 2026-08-16

### Corrected

- Extended Claude and Gemini verification probes to the same 60-second window used for Codex.
- Allowed explicitly approved Gemini probes to run from their isolated temporary workspace with `--skip-trust`, without changing normal Gemini workflow invocations.
- Retained the Codex isolated-probe correction and actionable verification error introduced in `v1.1.0-beta.4`.

### Release status

- `v1.1.0-beta.5` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.5.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.5.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.4] - 2026-08-16

### Corrected

- Allowed explicitly approved Codex model probes to run from their intentionally isolated non-repository directory without weakening normal Codex workflow checks.
- Increased the Codex model-verification window from 10 seconds to 60 seconds for high-reasoning models.
- Added an actionable, redacted error when an approved model probe cannot be verified, while preserving the no-save failure behavior.

### Release status

- `v1.1.0-beta.4` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.4.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.4.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.3] - 2026-08-16

### Corrected

- Replaced the generic `Error: command failed` response when `configure` is run before project initialization with `Project is not initialized. Run three-aimigos init first.`
- Preserved generic error redaction for unrelated internal failures.

### Release status

- `v1.1.0-beta.3` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.3.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.3.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.2] - 2026-08-16

### Corrected

- Expanded `Show all compatible models` from four baseline entries to 46 active general-purpose, reasoning, and coding models across Anthropic, OpenAI, Google Gemini, and xAI.
- Allowed exact-model validation for every documented Claude, Codex, and Gemini catalog entry instead of only one hardcoded model per provider.
- Added safe Grok verification through the installed CLI model list.
- Recognized the current Codex `login status` output when Codex writes it to stderr.
- Kept GPT-5.5 as the initial Architect recommendation while exposing all additional versions on request.

### Release status

- `v1.1.0-beta.2` is available as a private GitHub prerelease for authorized repository users.
- The release assets are `the-three-aimigos-1.1.0-beta.2.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.
- See [release notes](docs/release-notes-v1.1.0-beta.2.md) and the [Quick Install](docs/quick-install.md).

## [1.1.0-beta.1] - 2026-08-15

### Added

- A non-billable prerequisite diagnostic available as `npm run prerequisites` or `three-aimigos prerequisites`, with actionable checks for Node.js, Git, the three core provider CLIs, and optional Grok Build.
- Public README with an accurate private-repository and unpublished-prerelease status.
- Installation guidance for Codex, Claude Code, Gemini CLI, local receipt-backed host integrations, and future host-native distribution.
- Complete CLI, roles, profiles, model catalog, security, privacy, recovery, troubleshooting, contribution, and vulnerability-reporting documentation.
- Offline documentation contract tests covering commands, installation routes, model IDs, safety wording, source links, and legacy-brand exclusions.
- Host activation and verification steps for local skills, Claude marketplace plugins, and Gemini extensions.
- Npm package contents for every guide linked from the packaged README.
- Typed, redacted workflow activity snapshots and bounded token-coverage reporting.
- A secured local-only, session-key protected, read-only dashboard service.
- Responsive Live Run, Run History, Provider Health, and Configuration views using packaged assets only.
- Conservative token labels for exact, partial estimate, pending, and not reported usage.
- A complete Windows Quick Install covering provider prerequisites, authenticated private-release download, SHA-256 verification, PATH recovery, host installation, project setup, workflows, updates, and uninstall.
- GitHub prerelease notes and an npm package contract test that inspects the real `npm pack --json --dry-run` file list.

### Corrected

- Clarified that executable workflows currently require whole-repository permission and that `--path` cannot execute provider work.
- Defined the Visionary boundary as no project mutation without claiming that provider hosts cannot perform terminal reads.
- Documented `models refresh --allow-probe` as transient diagnostic verification that does not persist or configure roles.

### Release status

- `v1.1.0-beta.1` is prepared as a GitHub prerelease and is available only to authorized repository users.
- The GitHub repository remains private; no anonymous or general-public access is claimed.
- The release assets are `the-three-aimigos-1.1.0-beta.1.tgz` and `SHA256SUMS.txt`.
- The npm package is not published; `npm install -g the-three-aimigos@next` remains a future route.
- No live provider calls were used to prepare the documentation or package contract.
- See [release notes](docs/release-notes-v1.1.0-beta.1.md) and the [Quick Install](docs/quick-install.md).

[1.1.0-beta.16]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.16
[1.1.0-beta.15]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.15
[1.1.0-beta.14]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.14
[1.1.0-beta.13]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.13
[1.1.0-beta.12]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.12
[1.1.0-beta.11]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.11
[1.1.0-beta.10]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.10
[1.1.0-beta.9]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.9
[1.1.0-beta.8]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.8
[1.1.0-beta.7]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.7
[1.1.0-beta.6]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.6
[1.1.0-beta.5]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.5
[1.1.0-beta.4]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.4
[1.1.0-beta.3]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.3
[1.1.0-beta.2]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.2
[1.1.0-beta.1]: https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.1
