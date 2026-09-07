# Usage

Run Three AImigos from the project root. Initialize once with `three-aimigos init`, inspect the effective state with `three-aimigos status`, and then start an executable provider workflow with explicit repository scope.

## CLI reference

```text
three-aimigos install [--host codex|claude|gemini|all] [--dry-run]
three-aimigos init
three-aimigos configure
three-aimigos doctor [--json]
three-aimigos prerequisites [--json]
three-aimigos models refresh [--allow-probe]
three-aimigos dashboard [--port <port>] [--no-open]
three-aimigos start <objective> [--acceptance <criterion>] [--path <path>] [--capability <need>] [--role <role>] [--material] [--whole-repository] [--timeout-seconds <seconds>]
three-aimigos status [--json]
three-aimigos uninstall [--dry-run] [--remove-project-config]
```

### `install`

Installs or updates the shared skill for one host or all hosts. Use `--dry-run` to inspect the plan. Receipt-backed ownership prevents overwriting unowned or locally modified files.

### `init`

Creates `.three-aimigos/config.json` through an interactive wizard. It checks the local environment, displays provider health, asks for model assignments and a Focused, Standard, or Full Council profile, and requires confirmation before a model access probe that may incur provider charges.

### `configure`

Changes role assignments and the workflow profile. Use it instead of editing model fallbacks into prompts. Reconfiguration does not make unavailable provider access available.

### `doctor`

Checks project configuration, local state, provider installation, authentication status, and the selected Google backend. `--json` emits a sanitized machine-readable report. Doctor reports recovery commands and does not grant missing credentials.

### `prerequisites`

Checks Node.js 22+, Git, Claude Code, Codex, Gemini CLI, and Grok Build. Before project initialization, any three usable provider CLIs satisfy the provider requirement. In an initialized project, the command derives the required providers from the saved role assignments and treats unselected providers as optional. It reports the next install or sign-in action and exits `1` only when a required item needs attention. It runs local version and authentication-status checks only; it never invokes a model or makes a billable probe. Gemini CLI does not provide a separate safe status check, so run `gemini` once to sign in; `init` requests confirmation before any potentially billable model-access probe. Exit code `2` means the diagnostic itself could not produce a trustworthy report.

### `models refresh`

Without `--allow-probe`, refreshes documentation and local discovery data without invoking models; newly documented entries remain `known`. With `--allow-probe`, the CLI may make a bounded provider call to verify exact account access. Probes may consume subscriptions, credits, or API charges.

### `dashboard`

Starts the local operational dashboard for the current project. The server binds only to loopback, generates a new 256-bit session key for the process, accepts keyed read-only GET requests, and serves packaged local assets. `--port <port>` requests a specific loopback port and `--no-open` prevents automatic browser launch.

The dashboard stays attached to the terminal until `Ctrl+C`. Use a second terminal in the same project for workflows. It shows Live Run, Run History, Provider Health, and Configuration without editing project or provider state. It does not add telemetry, does not host workflow content, and does not invoke providers.

Live Run and Run History require `summary` or `full` retention. When retention is `none`, workflows still complete normally, but no live snapshot or run history is written; Provider Health and Configuration remain available.

Token reporting is deliberately conservative:

- **exact:** all covered invocations supplied exact structured token counts.
- **partial estimate:** every invocation is covered, but at least one count was estimated.
- **pending:** the current run has not completed token accounting.
- **not reported:** one or more invocations did not supply trustworthy totals; any coverage ratio remains visible.

### `status`

Shows the effective configuration and provider health without allowing model probes. Use `--json` for scripts. Status output is sanitized and does not include credentials.

### `uninstall`

Removes unchanged files owned by the installation receipt. It preserves project configuration unless `--remove-project-config` is explicit and retains modified files rather than deleting them.

## Start a workflow

`--whole-repository` is currently required for executable provider workflows. The CLI signature retains `--path <path>` as a future-compatible interface, but path-only starts fail closed before provider calls: configured provider command surfaces cannot enforce a narrow manifest. This limitation does not make broader context appropriate for a request that should remain narrow.

Whole-repository example:

```powershell
three-aimigos start "Implement the approved release fix" --whole-repository --acceptance "npm run verify passes" --material
```

`--acceptance`, `--path`, and `--capability` are repeatable in the CLI interface. Valid capability needs are `research`, `multimodal`, `long-context`, and `alternatives`. A media path must be accessible and included in permitted context; Three AImigos does not claim to watch inaccessible media.

Use `--role architect`, `--role auditor`, or `--role visionary` only when the configured profile is Focused. Standard and Full Council own their role selection, so do not pass `--role` with those profiles.

Each provider call has a five-minute timeout by default. Use `--timeout-seconds 900` for work that needs up to fifteen minutes per call (valid range: 1–86400 seconds). This requests termination of each model process, including its internal retries; a workflow with multiple phases can take longer overall. Windows exit/stdio cleanup may outlast the termination trigger, so it is not a guaranteed wall-clock ceiling. A timeout reports `timed-out` and does not substitute another model.

Failed runs display the affected role, provider, model, and safe diagnostic code, even with retention set to `none`. Gemini quota failures direct you to restore capacity or explicitly reconfigure the role; repeatedly retrying an exhausted quota is not a recovery strategy.

## Invoke The Three AImigos

Run these commands from the target project's root after `three-aimigos init` has completed successfully.

### Focused role invocation

Use the configured **Focused** profile with exactly one role:

```powershell
# Independent, read-only review
three-aimigos start "Review the authentication flow for defects" --whole-repository --role auditor

# Alternatives or accessible media analysis
three-aimigos start "Compare migration approaches" --whole-repository --role visionary --capability alternatives

# Implementation or correction work
three-aimigos start "Implement the approved migration plan" --whole-repository --role architect --acceptance "npm run verify passes"
```

### Standard invocation

Use the configured **Standard** profile without `--role`. Add `--material` when an independent Auditor review is required, and add capability needs only when they are needed:

```powershell
three-aimigos start "Implement the approved release fix" --whole-repository --material --acceptance "npm run verify passes"
three-aimigos start "Analyze the supplied architecture diagram" --whole-repository --capability multimodal
```

### Full Council invocation

Configure the **Full Council** profile during `init` or `configure`, then invoke the same start surface without `--role`:

```powershell
three-aimigos start "Plan, implement, and independently review the release hardening work" --whole-repository --material --acceptance "All verification passes"
```

The CLI announces whole-repository context and the planned provider/model calls before dispatch. It stops rather than silently substituting an unavailable provider or model. Run `three-aimigos doctor` first when provider access is unavailable, then use `three-aimigos configure` to make an explicit supported assignment change.

## Profile behavior

- **Focused:** invokes exactly the role named by `--role`.
- **Standard:** starts with the Architect, adds the Visionary when capability needs are declared, and adds the Auditor when `--material` is present.
- **Full Council:** runs Architect, Auditor, and Visionary analysis, discloses their coordination handoff, and always requires audit. It must be enabled in project configuration.

See [Roles and profiles](roles.md) for permissions and verdict rules.

## Context disclosure

For executable starts, `--whole-repository` is explicit permission, not a default. Path-only starts fail closed before provider calls until configured provider command surfaces can enforce a narrow manifest.

Before provider work, the CLI presents visible context disclosure notices for whole-repository access and expected provider calls. It also discloses structured coordination handoffs. The expected-call list identifies role, provider, model, phase, availability, and whether the call is conditional.

## Results and limits

Results identify workflow state, profile, provider calls, normalized role responses, evidence, assumptions, risks, confidence, files, verification, council perspectives, explicit disagreements, and recovery actions. Differently worded positions with an `APPROVED` Auditor verdict appear as perspectives; `CHANGES_REQUIRED` or `BLOCKED` keeps the Disagreements heading. Only a real Auditor response can include those verdicts.

The current start path has no automatic provider retry budget. A material correction loop is capped at two audit rounds. Timeouts, malformed responses, unsupported command surfaces, denied permissions, and provider failures return explicit states and recovery actions instead of changing providers or models.

Exit code `0` means the workflow completed. Exit code `1` covers blocked, timed out, canceled, malformed, failed, unsupported, or user-decision states. Exit code `2` is reserved for invalid requests and permission-denied results.

## Records and redaction

The configuration schema supports `none`, `summary`, or `full` retention, and `init` sets `summary`. The current `start` command writes a summary for any non-`none` setting. Summary files under `.three-aimigos/runs/` contain timestamps, profile, role/provider/model availability, relative file paths, verdict, workflow state, and an error category.

The record layer can write full content only with explicit confirmation captured before that run starts. The current CLI does not expose that confirmation path, so normal `three-aimigos start` runs do not write full-content records.

Terminal output, process output, file paths, model labels, and full JSON records pass through redaction. Treat redaction as defense in depth: keep secrets, account identifiers, and sensitive content out of objectives and configuration.
