# The Three Aimigos Dashboard and Brand Refresh Design

**Date:** 2026-08-13

**Status:** Proposed for implementation

**Release target:** `0.2.0-alpha.0` test package

## Objective

Prepare The Three Aimigos for external testing by standardizing the display name, adding a local operations dashboard that shows the Architect, Auditor, and Visionary working together, and producing an installable npm package archive. The dashboard must preserve the product's local-first privacy boundary and must not add hosted infrastructure, accounts, telemetry, or recurring service cost.

## Naming Contract

The public display name becomes **The Three Aimigos**. Display copy using `The Three AIMigos`, `Three AIMigos`, or `The Three AImigos` changes to `The Three Aimigos` or `Three Aimigos` as grammatically appropriate.

Stable machine identifiers do not change:

- npm package: `the-three-aimigos`
- CLI executable: `three-aimigos`
- skill and plugin identifier: `the-three-aimigos`
- project state directory: `.three-aimigos`
- GitHub repository: `iambigd60/The-Three-AImigos`
- existing configuration schemas and role identifiers

This avoids breaking install commands, filesystem ownership receipts, links, configuration files, and future upgrades for a presentation-only capitalization change.

## User Experience

The CLI adds:

```text
three-aimigos dashboard [--port <port>] [--no-open]
```

Running the command from an initialized project starts a local dashboard server, opens the user's browser by default, and prints the complete local URL. The server remains attached to that terminal until the user presses `Ctrl+C`. `--no-open` suppresses browser launch, and `--port` requests a specific available port. The default uses an available ephemeral port to avoid collisions.

The dashboard uses the approved Crusher Labs terminal visual language:

- near-black green canvas and panel surfaces
- monospaced typography
- cyan for navigation and informational labels
- green for healthy or completed states
- orange for active work and decisive actions
- restrained square borders, minimal elevation, and no decorative gradients
- responsive desktop and mobile layouts

The first release contains these views:

1. **Live run:** objective, profile, elapsed time, role cards, current phase, handoff activity, verification status, provider calls, audit rounds, changed-file count, fallback count, and token usage.
2. **Run history:** sanitized completed-run summaries already retained by the project.
3. **Provider health:** installed, authenticated, verification-required, or unavailable status without billable probes.
4. **Configuration:** read-only profile and role/provider/model assignments.

Settings changes, starting workflows, and stopping provider processes remain CLI operations in this release. The dashboard is observational and cannot mutate project files or provider state.

## Runtime Architecture

```mermaid
flowchart LR
    CLI["three-aimigos start"] --> ORCH["Workflow orchestrator"]
    ORCH --> PROVIDERS["Provider CLIs"]
    ORCH --> EVENTS["Sanitized run event recorder"]
    EVENTS --> STATE[".three-aimigos/dashboard/current.json"]
    ORCH --> HISTORY[".three-aimigos/runs/*.summary.json"]
    DASH["three-aimigos dashboard"] --> SERVER["Local read-only HTTP server"]
    SERVER --> STATE
    SERVER --> HISTORY
    SERVER --> CONFIG["Sanitized project configuration"]
    BROWSER["Browser dashboard"] --> SERVER
```

The orchestrator gains an optional event callback. It emits bounded events at workflow start, role start, role completion, coordination handoff, audit verdict, correction round, workflow completion, and workflow failure. Event reporting is best-effort: a dashboard write failure is recorded as a sanitized diagnostic but never changes provider results or a valid Auditor verdict.

The default CLI event recorder converts events into one versioned dashboard snapshot and writes it atomically. It retains at most 100 activity rows and never stores raw prompts, complete model responses, provider stderr, credentials, account identifiers, or absolute file paths. Completed workflow summaries continue to use the existing run-record policy.

The browser polls a versioned JSON endpoint while a run is active. Server responses are generated from validated schemas rather than serving arbitrary files from the project. The UI displays a disconnected or stale state when updates stop; it never invents progress.

## Local Server Security

- Bind only to `127.0.0.1`; no LAN or public binding option is included.
- Generate a high-entropy session key and require it for HTML, API, and event requests.
- Set `Cache-Control: no-store`, a restrictive Content Security Policy, `X-Content-Type-Options: nosniff`, and `Referrer-Policy: no-referrer`.
- Serve only embedded/package-owned dashboard assets and schema-validated JSON.
- Do not expose a generic static file path, directory listing, write endpoint, command endpoint, or provider invocation endpoint.
- Redact all displayed strings again at the HTTP presentation boundary.
- Shut down cleanly on `Ctrl+C` and do not leave a background service running.

## Token Usage

Provider invocation results gain optional normalized usage metadata:

```ts
interface ProviderTokenUsage {
  inputTokens?: number;
  cachedInputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  reporting: "exact" | "partial-estimate" | "not-reported";
}
```

Adapters parse exact non-negative integer counts only from documented structured output fields already returned by the invoked CLI. Unknown fields, malformed values, and contradictory totals are rejected rather than guessed.

When exact usage is unavailable, the coordinator may calculate a conservative visible-text estimate from the prompt sent by Three Aimigos and the final response it received. That value is labeled **partial estimate** because provider-side repository context, tool calls, reasoning, caching, and hidden instructions may not be represented. Missing data is displayed as **not reported**, never as zero. The dashboard does not estimate currency cost.

Token metadata is included in the live dashboard snapshot and optional sanitized run summary. It is operational usage data, not authentication-token data, and remains subject to schema validation and size limits.

## Dashboard Data Model

The dashboard snapshot includes:

- schema version and run identifier
- objective as redacted, length-bounded display text
- profile, workflow state, start/update/completion timestamps
- role, provider, configured model, phase, and status
- expected and completed provider call counts
- current and maximum audit rounds
- relative changed-file count without file contents
- fallback count and visible recovery state
- bounded sanitized activity events
- per-role and aggregate token usage with reporting quality

The dashboard reads existing project configuration through the same validated store used by the CLI. It does not read provider credential files.

## Packaging and Installation

The test release version becomes `0.2.0-alpha.0`. The package includes compiled CLI code plus dashboard HTML, CSS, and JavaScript assets. `npm pack` must produce a `.tgz` archive that can be installed on a clean test machine with:

```powershell
npm install -g .\the-three-aimigos-0.2.0-alpha.0.tgz
three-aimigos prerequisites
three-aimigos install --host all
three-aimigos dashboard
```

The package archive is a local test artifact and is not committed to Git. Publication to npm or a public marketplace remains a separate, explicit release action.

The Windows PATH helper approved in the prior installation discussion is included in this release. It adds only existing, verified executable directories for Node/npm, Git, Claude, Codex, Gemini, and the linked or globally installed Three Aimigos CLI. It updates the current PowerShell session and the persistent user PATH without deleting or reordering unrelated entries.

## Testing and Verification

- Unit tests cover display-name normalization, event schemas, bounded/redacted snapshots, exact and estimated token parsing, and server request authorization.
- Integration tests cover live workflow transitions, dashboard history/config/provider-health endpoints, loopback binding, CLI options, and clean shutdown.
- Documentation tests enforce `The Three Aimigos` display capitalization while allowing stable lowercase identifiers and the existing GitHub repository spelling.
- Packaging tests inspect the tarball for compiled dashboard assets, skill files, manifests, and documentation.
- Browser verification uses Playwright at desktop and mobile sizes to confirm the dashboard renders, updates, remains nonblank, and has no overlapping controls or text.
- Release verification runs `npm run verify`, `npm pack --dry-run`, installs the generated tarball into an isolated temporary npm prefix, exercises non-billable commands, and records the archive path plus SHA-256 hash.

No provider model call is made solely to test the dashboard. Fixture providers drive live-state tests.

## Delivery Estimate

The display-name update alone is small: approximately 24 tracked files and 79 current `AIMigos` display occurrences, plus tests that protect stable identifiers.

The dashboard is a medium feature because the current runtime records only completed summaries and does not expose live orchestration events or normalized token usage. Expected implementation scope is four substantial delivery tasks:

1. brand, PATH, and release metadata
2. live event and token-usage contracts
3. local server and packaged dashboard UI
4. documentation, browser verification, and clean-package testing

For one senior engineer this is roughly four to seven focused working days. With agent-driven implementation and review, the likely elapsed time is one long session or two shorter sessions, assuming provider output fixtures do not reveal undocumented token-shape conflicts.

## Risks and Mitigations

| Risk | Impact | Likelihood | Mitigation | Contingency |
| --- | --- | --- | --- | --- |
| Provider CLIs report incompatible token fields | Medium | High | Strict per-provider parsers and reporting-quality labels | Show `not reported` without blocking the run |
| Live event writes affect orchestration | High | Low | Optional best-effort observer and atomic writes | Disable dashboard recording and preserve workflow result |
| Local dashboard exposes sensitive project data | High | Low | Loopback-only keyed server, fixed routes, schema validation, redaction | Fail closed and serve no run data |
| Packaged UI assets are missing | High | Medium | Tarball-content tests and isolated install smoke | Block test release packaging |
| Display rename breaks identifiers | High | Low | Explicit allowlist for stable identifiers and regression tests | Revert presentation-only files before release |
| Dashboard grows into a second control plane | Medium | Medium | Read-only first release with no mutation endpoints | Keep actions as displayed CLI commands |

## Success Criteria

- Every public display reference uses **The Three Aimigos**.
- Existing `three-aimigos` commands, package name, skill ID, state paths, and GitHub links continue to work unchanged.
- A user can run the dashboard locally and see each role transition and handoff during a fixture-driven Full Council workflow.
- Token values are visibly identified as exact, partial estimates, pending, or not reported.
- The dashboard exposes no raw prompt, complete response, credential, account identifier, absolute path, or generic project file endpoint.
- The final `.tgz` installs in an isolated prefix and runs its non-billable verification commands.
- The project adds no hosted infrastructure and no recurring monthly cost.
