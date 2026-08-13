# Security and Privacy

Three AIMigos is a local orchestrator. It coordinates installed provider CLIs; it is not an identity provider, credential broker, telemetry service, or hosted execution environment.

For a security vulnerability in the project itself, follow the private process in [SECURITY.md](../SECURITY.md).

## Provider authentication

Sign in with each provider's own CLI. Three AIMigos does not copy credentials into `.three-aimigos/config.json`, prompts, receipts, or run records, and it cannot access missing credentials. Never place secrets in objectives, acceptance criteria, configuration, bug reports, or test fixtures.

Provider CLIs may transmit prompts and permitted context to their services. Review the provider's account, data, retention, and billing policies before use.

## Context boundaries and disclosure

Every workflow requires explicit path scope:

- Use one or more `--path <path>` flags for bounded context.
- Use `--whole-repository` only when the entire project is required.
- Paths must resolve within the project; traversal and link-based escapes are rejected.
- A media path is usable only if the file exists in permitted context and the selected provider surface can access it.

The CLI discloses whole-repository permission, expected provider calls, and cross-role handoffs. Expected calls include role, provider, model, phase, availability, and conditional status so the user can understand what is about to leave the local coordinator.

## Permissions by role

The Auditor is always read-only. The Visionary is limited to read, research, and accessible multimodal analysis and cannot approve work. The Architect receives write and terminal operations only in execution or correction phases. Role prompts cannot expand these coordinator-owned permissions.

## Local records

- `.three-aimigos/config.json` stores project role assignments and policies, not credentials.
- `.three-aimigos/state.json` stores machine-local provider status and is ignored by Git.
- `.three-aimigos/runs/` stores run summaries and is ignored by Git.
- Summary retention is the default; `none` disables run records.

Summary records contain timestamps, relative file paths, provider/model labels, availability, state, error category, and an optional Auditor verdict. Although the schema and record layer define a `full` mode, full content requires explicit per-run confirmation and the current CLI does not expose that path. A normal `three-aimigos start` therefore writes only a summary for any non-`none` retention setting.

## Redaction limits

Terminal and process output are sanitized, and sensitive-looking text and fields are redacted before display or record publication. Full JSON records recursively redact sensitive field names. Records are written through same-directory temporary files with restrictive file modes before atomic replacement.

Redaction is best effort, not a guarantee that arbitrary confidential prose will be recognized. Keep sensitive material out of the workflow unless it is necessary, permitted, and acceptable to the selected providers. Review a record before sharing it.

## Installer ownership

The host installer tracks package-owned files with hashes in a receipt. It refuses to overwrite an unowned same-name skill and retains locally modified owned files. Updates and removals use recovery artifacts and bounded host directories. The installer does not edit provider authentication or unrelated marketplace entries.

## Network services and cost

Three AIMigos does not add telemetry and does not host workflow content. Network behavior comes from provider-owned CLIs or an explicit research capability. Provider usage may consume subscriptions, credits, or API charges.

The project is not affiliated with Anthropic, OpenAI, Google, or xAI. Provider names are compatibility identifiers, not endorsements.
