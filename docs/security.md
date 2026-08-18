# Security and Privacy

Three AImigos is a local orchestrator. It coordinates installed provider CLIs; it is not an identity provider, credential broker, telemetry service, or hosted execution environment.

The local trust boundary is the signed-in operating-system account. The CLI rejects pre-existing linked paths, junctions, reparse-point redirects, and paths that resolve outside the physical project root. It cannot protect files from another process running as the same account that already has permission to rename or replace project directories while a workflow is writing them; such a process can directly read, move, alter, or delete the user's project data. Do not run The Three AImigos alongside untrusted same-account software.

For a security vulnerability in the project itself, follow the private process in [SECURITY.md](../SECURITY.md).

## Provider authentication

Sign in with each provider's own CLI. Three AImigos does not copy credentials into `.three-aimigos/config.json`, prompts, receipts, or run records, and it cannot access missing credentials. Never place secrets in objectives, acceptance criteria, configuration, bug reports, or test fixtures.

Provider CLIs may transmit prompts and permitted context to their services. Review the provider's account, data, retention, and billing policies before use.

## Context boundaries and disclosure

Every executable provider workflow currently requires explicit `--whole-repository` permission. The `--path <path>` option remains in the CLI signature for future compatibility, but path-only starts fail closed before provider calls because the configured provider command surfaces cannot enforce a narrow manifest. There is no executable `--path` alternative today.

Potentially billable model probes used by `init`, `configure`, and `models refresh --allow-probe` run from fresh temporary working directories. The probe process cannot load the target repository's instructions. Claude suppresses setting sources and MCP servers, Codex ignores user configuration and rules, and Grok runs verbatim without memory or MCP meta-tools. The same provider isolation is applied to workflow calls. Gemini CLI may still apply its user-level configuration. A Codex probe writes its final message to a unique receipt inside the temporary directory. The receipt proves access only when it contains exactly `OK`, the process was not canceled, and the JSONL stream contains no fatal, malformed, duplicate-message, conflicting-response, or model-mismatch evidence. The receipt is deleted after validation, and the temporary directory is removed after the probe.

- Run a workflow only when sharing whole-repository context with the configured providers is appropriate.
- If the task requires narrower context, stop instead of adding `--whole-repository` merely to bypass the limitation.
- Traversal and link-based escapes are rejected.
- A media path is usable only if the file exists in the repository context and the selected provider surface can access it.

The CLI discloses whole-repository permission, expected provider calls, and cross-role handoffs. Expected calls include role, provider, model, phase, availability, and conditional status so the user can understand what is about to leave the local coordinator.

## Permissions by role

The Auditor is always read-only. The Visionary is limited to read, research, and accessible multimodal analysis and cannot approve work. The Architect receives write and terminal operations only in execution or correction phases. Role prompts cannot expand these coordinator-owned permissions.

## Local records

- `.three-aimigos/config.json` stores project role assignments and policies, not credentials.
- `.three-aimigos/state.json` stores machine-local provider status and is ignored by Git.
- `.three-aimigos/runs/` stores run summaries and is ignored by Git.
- Summary retention is the default; `none` disables run records and live dashboard snapshots.

Summary records contain timestamps, relative file paths, provider/model labels, availability, state, error category, and an optional Auditor verdict. Although the schema and record layer define a `full` mode, full content requires explicit per-run confirmation and the current CLI does not expose that path. A normal `three-aimigos start` therefore writes only a summary for any non-`none` retention setting.

## Redaction limits

Terminal and process output are sanitized, and sensitive-looking text and fields are redacted before display or record publication. Full JSON records recursively redact sensitive field names. Records are written through same-directory temporary files with restrictive file modes before atomic replacement.

Redaction is best effort, not a guarantee that arbitrary confidential prose will be recognized. Keep sensitive material out of the workflow unless it is necessary, permitted, and acceptable to the selected providers. Review a record before sharing it.

## Installer ownership

The host installer tracks package-owned files with hashes in a receipt. It refuses to overwrite an unowned same-name skill and retains locally modified owned files. Updates and removals use recovery artifacts and bounded host directories. The installer does not edit provider authentication or unrelated marketplace entries.

## Local dashboard boundary

`three-aimigos dashboard [--port <port>] [--no-open]` starts a local-only, read-only dashboard. It binds to loopback rather than a network interface and generates a new 256-bit session key for each process. The key is required for the page, packaged assets, and fixed read-only API routes. Do not share the keyed URL.

The server validates and re-redacts snapshots, history, provider health, and configuration at the presentation boundary. It rejects linked roots, path escapes, oversized JSON files, unknown routes, non-GET requests, and malformed records. The dashboard never writes configuration, run records, provider credentials, or workflow commands.

Dashboard token labels are evidence labels, not billing statements: **exact** means all covered invocations supplied exact structured usage; **partial estimate** means complete invocation coverage includes at least one estimate; **pending** means the run is still accounting; and **not reported** means trustworthy totals are unavailable for one or more invocations. Missing values are not displayed as zero.

The dashboard does not add telemetry, does not host your work, and does not call providers. It reads local redacted records. Provider workflows launched separately still use the provider CLIs and may incur their normal charges.

Live Run and Run History data require `summary` or `full` retention. With retention set to `none`, workflows still run normally, but the coordinator does not publish `.three-aimigos/dashboard/current.json` or retained run records; Provider Health and Configuration remain available.

## Network services and cost

Three AImigos does not add telemetry and does not host workflow content. Network behavior comes from provider-owned CLIs or an explicit research capability. Provider usage may consume subscriptions, credits, or API charges.

The project is not affiliated with Anthropic, OpenAI, Google, or xAI. Provider names are compatibility identifiers, not endorsements.
