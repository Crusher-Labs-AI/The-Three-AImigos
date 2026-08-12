# The Three AIMigos Design Specification

**Date:** 2026-08-12
**Status:** Approved design
**Product:** The Three AIMigos
**Distribution:** Public GitHub repository at `https://github.com/iambigd60/The-Three-AImigos` and npm package `the-three-aimigos`
**CLI command:** `three-aimigos`
**Skill name:** `the-three-aimigos`

## Executive Summary

The Three AIMigos is an IDE-terminal orchestration tool that lets a user assign models from Anthropic, OpenAI, and Google to three distinct roles: the Architect, the Auditor, and the Visionary. xAI/Grok is an optional fourth provider. A terminal wizard validates the local environment, presents models the current user can reasonably access, records project-level role assignments, and coordinates bounded handoffs between provider-owned command-line tools.

The product is distributed as a multi-host plugin containing a shared Agent Skill and a TypeScript CLI. Host manifests let Codex, Claude Code, and Gemini-compatible runtimes discover the same skill. The CLI owns configuration, model discovery, subprocess execution, safety limits, and durable run summaries; the skill recognizes appropriate user requests and calls the CLI. Credentials remain with provider-owned authentication, no hosted service is required, and version 1 collects no telemetry.

This is a clean implementation. No prior skill text, fixed model assumptions, auto-routing rules, output layout, or role names are carried into the product.

## User Value

- Users choose which compatible model fills each role instead of accepting a fixed provider hierarchy.
- Independent auditing reduces the chance that one model approves its own blind spots.
- Capability-aware recommendations make multimodal, long-context, coding, and reasoning strengths visible at setup time.
- Honest availability states prevent documented models from being presented as usable when the account cannot access them.
- Provider-owned authentication avoids creating another credential store or account system.
- Bounded workflows expose context sharing, retries, and likely provider usage before costs grow.

## Product Form: Plugin Containing a Skill

The public product is called a plugin because it is a versioned, installable package intended for community distribution. Its behavioral component is an Agent Skill, and its execution component is the CLI.

- **Plugin manifests** provide installation, metadata, namespacing, and updates for supported hosts.
- **The shared Agent Skill** teaches each host when to initialize or invoke Three AIMigos.
- **The CLI** performs deterministic setup, validation, model discovery, orchestration, and recording.

A skill alone would be adequate for a personal prompt workflow, but not for this product's wizard, subprocess control, cross-platform tests, versioned distribution, or public installation experience. The shared skill remains independently installable as a compatibility fallback when a host does not support the repository's plugin manifest.

The repository carries host-specific manifests around one shared implementation:

```text
.codex-plugin/plugin.json
.claude-plugin/plugin.json
gemini-extension.json
skills/the-three-aimigos/SKILL.md
src/
```

The manifests must not fork the role rules or orchestration behavior. All hosts load the same skill, and the skill delegates to the same `three-aimigos` CLI.

## Objectives

1. Give users a guided, professional way to assign AI models to complementary project roles.
2. Work from integrated terminals in VS Code, Cursor, Windsurf, and comparable IDEs on Windows, macOS, and Linux.
3. Support Anthropic, OpenAI, and Google as required providers, with xAI/Grok optional.
4. Show a verified or honestly qualified model catalog rather than a permanent list of assumed model IDs.
5. Preserve independent review by assigning the Auditor to a different provider from the Architect by default.
6. Keep authentication, credentials, and billing relationships under each provider's existing tools.
7. Be safe to publish as an open-source project with reproducible tests and complete installation documentation.

## Non-Goals for Version 1

- A native VS Code extension or graphical IDE panel.
- A hosted control plane, account system, telemetry service, or remote database.
- Storage or brokerage of provider credentials.
- A universal API gateway that bypasses provider-owned CLIs.
- Automatic installation or authentication of third-party provider software.
- Support for every specialized generation, embedding, moderation, or speech model as an agent role.
- Silent model substitution, unbounded retries, or autonomous spending.
- Guaranteed access to a model merely because the provider documents it.

## Product Vocabulary

### The Architect

The Architect owns delivery. It interprets the request, plans the work, edits project files, runs commands and tests, and produces the requested deliverable. "Architect" includes implementation responsibility; it is not limited to system design.

### The Auditor

The Auditor independently evaluates requirements, plans, changes, test evidence, security, reliability, maintainability, and cost. It is read-only by default and returns one explicit verdict: `APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`.

### The Visionary

The Visionary expands the solution space. It handles research, multimodal analysis, large-context synthesis, product alternatives, visual direction, and creative production. It may create requested artifacts but does not approve the Architect's work.

### The Coordinator

The provider session active in the IDE is the coordinator, not a fourth AIMigo. It gathers the user's request, invokes the configured CLI workflow, presents disagreements, and returns control to the user. When the host model is also the configured Architect, it may perform the Architect role directly; otherwise the CLI invokes the configured Architect provider.

## User Experience

### Installation

The public installation path is:

```text
npm install -g the-three-aimigos
three-aimigos install
three-aimigos doctor
```

`three-aimigos install` explicitly installs or updates the shared skill under the cross-runtime agent skill directory. It does not install provider CLIs or initiate provider authentication without user action.

### First Project Use

From an IDE terminal in the project root, the user runs:

```text
three-aimigos init
```

Invoking the Three AIMigos skill in an unconfigured project has the same result: the skill detects the missing project configuration and launches `three-aimigos init`.

The wizard:

1. Detects the operating system, project root, Git state, and installed provider CLIs.
2. Reports provider installation, version, and authentication state.
3. Refreshes provider and model information.
4. Presents recommended Architect models and an option to show all compatible models.
5. Presents Auditor models, preferring a provider different from the Architect.
6. Presents Visionary models, prioritizing relevant multimodal and long-context capabilities.
7. Selects a workflow profile.
8. Explains provider access methods and possible usage costs.
9. Shows the complete configuration for confirmation.
10. Saves the project configuration and runs non-generative validation where supported.

If access can only be confirmed by making a model request, the wizard asks permission and states that the probe may consume quota.

### Primary Commands

| Command | Purpose |
|---|---|
| `three-aimigos install` | Install or update the cross-runtime skill. |
| `three-aimigos init` | Configure the current project for first use. |
| `three-aimigos configure` | Change role assignments, profile, or policies. |
| `three-aimigos doctor` | Check runtime, providers, authentication, models, and configuration. |
| `three-aimigos models refresh` | Refresh provider model information and local availability. |
| `three-aimigos start` | Begin a configured workflow. |
| `three-aimigos status` | Show the effective project configuration without secrets. |
| `three-aimigos uninstall` | Remove the installed skill while preserving project configuration unless explicitly asked to remove it. |

## Architecture

```mermaid
flowchart TD
    IDE["IDE terminal"] --> Skill["Cross-runtime Three AIMigos skill"]
    Skill --> CLI["Three AIMigos CLI"]
    CLI --> Wizard["Setup wizard and doctor"]
    CLI --> Config["Project configuration"]
    CLI --> Catalog["Model catalog"]
    CLI --> Orchestrator["Role orchestrator"]

    Catalog --> Anthropic["Anthropic adapter"]
    Catalog --> OpenAI["OpenAI adapter"]
    Catalog --> Google["Google adapter"]
    Catalog --> XAI["Optional xAI adapter"]

    Orchestrator --> Architect["Architect"]
    Orchestrator --> Auditor["Auditor"]
    Orchestrator --> Visionary["Visionary"]
```

### Component Boundaries

The system is divided into focused modules:

- **CLI shell:** parses commands, owns terminal interaction, and maps exit codes to user-facing recovery choices.
- **Wizard:** gathers configuration through keyboard-driven prompts and never manipulates provider credentials.
- **Configuration store:** validates schema versions and separates portable project policy from machine-local discovery state.
- **Catalog:** normalizes provider models, capabilities, lifecycle state, and account availability.
- **Provider adapters:** detect provider tools, inspect safe status surfaces, discover or validate models, and invoke provider processes.
- **Orchestrator:** constructs bounded role requests, controls concurrency, enforces permissions, and terminates review loops.
- **Run recorder:** stores privacy-preserving execution summaries and optional user-approved full records.
- **Skill package:** defines activation conditions and delegates execution to the CLI.
- **Host manifests:** package the shared skill for Codex, Claude Code, and Gemini extension discovery without duplicating its instructions.

No provider-specific behavior may leak into the wizard or orchestrator. Provider differences remain behind adapter contracts.

## Configuration

### Portable Project Configuration

`.three-aimigos/config.json` is safe to commit. It contains:

- Schema version.
- Workflow profile.
- Provider and model assignment for each role.
- Google backend selection when applicable.
- Cross-provider Auditor policy.
- Maximum audit correction rounds.
- Run-retention preference.
- Full Council permission.

It never contains tokens, API keys, cookies, account identifiers, raw prompts, or complete model responses.

### Machine-Local State

`.three-aimigos/state.json` is excluded from Git. It contains:

- Detected executable paths and versions.
- Authentication status without account secrets.
- Model availability results and timestamps.
- Last successful doctor run.
- Non-sensitive local compatibility notes.

`.three-aimigos/runs/` is also excluded from Git by default.

### Default Policy

The initial configuration uses:

- Profile: `standard`.
- Cross-provider Auditor: required.
- Automatic audit correction rounds: maximum `2`.
- Run retention: `summary`.
- Full prompt and response retention: disabled.
- Silent fallback: disabled.
- Full Council: available only after the user sees expected provider calls.

An advanced user may allow the Architect and Auditor to share a provider, but the wizard must require explicit confirmation and record reduced review independence in status and run summaries.

## Provider Adapters

Every adapter implements the same conceptual operations:

- Detect whether the provider CLI is installed and report its version.
- Determine whether an authentication status can be checked safely.
- List or normalize supported models where a machine-readable surface exists.
- Validate a selected model through a provider-owned mechanism.
- Describe model capabilities relevant to the three roles.
- Build a subprocess invocation without shell interpolation.
- Parse structured output and normalize provider errors.
- Redact secrets and provider-specific sensitive fields from diagnostics.

### Anthropic

The Anthropic adapter uses Claude Code. It supports Claude Code aliases and full model names accepted by the installed CLI. An alias is recorded as an alias, not falsely presented as a pinned model version.

### OpenAI

The OpenAI adapter uses Codex CLI. Only models accepted by the installed Codex environment are eligible for agent roles. A model listed in the broader OpenAI API catalog remains `Known` until Codex compatibility and account access are verified.

### Google

The Google adapter supports two provider-owned backends:

- Antigravity CLI (`agy`) for personal Google AI Pro, Ultra, and free-tier terminal access.
- Gemini CLI (`gemini`) for supported enterprise, Google Cloud, or paid API-key access.

The wizard explains the distinction and chooses neither silently. The project configuration records the selected backend so later runs remain predictable.

### xAI

xAI/Grok is optional. When installed, the adapter uses the provider's model listing and invocation surfaces. Absence of Grok does not prevent initialization when the three required providers are healthy.

## Model Catalog

### Sources

The catalog uses this precedence:

1. Account-aware provider-native model discovery when safely available.
2. Installed CLI model metadata or selection surfaces when machine-readable.
3. A versioned package catalog derived only from official provider documentation.
4. An optional, user-approved access probe for a selected model.

The product does not scrape unofficial model lists, infer command IDs from marketing names, or treat API availability as proof of CLI availability.

### Availability States

| State | Meaning |
|---|---|
| `Verified` | The provider confirmed that the current account and backend can use the model. |
| `Known` | The model is officially documented and technically compatible, but account access is not confirmed. |
| `Unavailable` | The model, provider, CLI, backend, or account access is unavailable. |
| `Deprecated` | The model remains only for migration diagnostics and cannot be newly selected. |

Only `Verified` models are selected without an additional warning. Selecting a `Known` model triggers validation before configuration is finalized.

### Capability Metadata

Models are described using role-relevant capabilities:

- Agentic coding and tool use.
- Reasoning strength and effort controls.
- Context capacity category.
- Image, audio, video, and document input.
- Structured output reliability.
- Speed and cost category.
- Preview or stable lifecycle.
- Compatible provider backends.

Recommendations are explainable. The wizard states why a model is recommended for a role and allows the user to show all compatible choices.

Role recommendations never hard-bind a provider. Any compatible model with an acceptable availability state may be assigned to the Architect, Auditor, or Visionary, subject to the default cross-provider Auditor rule.

### Catalog Integrity Rule

A model identifier is never added until an official provider source or the installed provider tool exposes it. As of the design date, Google documentation does not establish `gemini-3.5-pro` as a Gemini CLI model ID, so that identifier is excluded. The same rule applies to every provider and future marketing name.

## Workflow Profiles

### Focused

The user invokes one selected role. No other role is called automatically. This is appropriate for bounded research, a requested audit, or a single creative task.

### Standard

The Architect performs the work. The Visionary joins only when the task requires research, multimodal input, long-context synthesis, or meaningful alternatives. The Auditor reviews material deliverables, code changes, releases, migrations, security-sensitive work, and explicit review requests.

### Full Council

All three roles assess the same consequential question using a common response contract. Analysis may run in parallel. The coordinator presents agreements and disagreements by evidence. Only the Architect may implement an approved direction, and the Auditor reviews the resulting work.

## Orchestration Contracts

Each role request includes:

- Run ID and role.
- User objective and acceptance criteria.
- Project root and permitted paths.
- Allowed operations.
- Relevant files, diff, or media manifest.
- Prior decisions required for continuity.
- Expected response fields.
- Deadline and retry budget.

Each normalized role response includes:

- Recommendation or result.
- Evidence.
- Assumptions.
- Risks.
- Confidence.
- Requested next action.
- Files changed or inspected.
- Test or verification evidence.

The Auditor response additionally contains exactly one verdict: `APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`.

## Execution and Permission Rules

- Provider processes use argument arrays and standard input, not shell-built command strings.
- The Architect receives write and terminal authority only within the configured project and user-approved task.
- The Auditor starts read-only. Remediation requires a separate user authorization or a new Architect task.
- The Visionary receives only the files and capabilities required for its assignment.
- Full Council analysis may run concurrently, but write-capable execution is serialized through the Architect.
- The coordinator must display disagreements and may not convert conflicting opinions into false consensus.
- The Architect may respond to Auditor findings for at most two automatic correction rounds.
- After the correction limit, the workflow stops and asks the user to decide.
- A role may not expand its file scope, provider permissions, or task objective without user approval.

## Failure Handling

Three AIMigos never silently changes providers or models. A missing CLI, expired login, unsupported model, malformed response, timeout, quota limit, process crash, or denied permission results in a clear state and one or more valid recovery actions:

- Retry the same model within the configured retry budget.
- Select another `Verified` model.
- Reconfigure the affected role.
- Continue without the role only when the selected workflow permits it.
- Stop without making further project changes.

Partial work is preserved and identified. Provider stderr is sanitized before display or storage. Errors include the provider, role, attempted model, command category, and actionable next step without printing credentials.

## Privacy, Security, and Cost

- Credentials remain in provider-owned stores and processes.
- Three AIMigos never copies secrets into project configuration.
- Version 1 sends no telemetry.
- Context is minimized per role and shown to the user before unusually broad transfers.
- Whole-repository transfer requires an explicit task need and user-visible notice.
- Full Council displays expected provider calls before execution.
- Retries and audit loops have fixed limits.
- Default run records contain model names, timestamps, decisions, verdicts, and file paths, not full prompts or file contents.
- Full record retention is opt-in and clearly identifies its privacy impact.
- Diagnostics redact common token, key, cookie, authorization, and connection-string forms.
- Provider usage may consume subscriptions, credits, or API charges; Three AIMigos does not describe provider calls as free.
- Version 1 has no hosted infrastructure, so the project itself has no recurring service cost.

## Platform Requirements

- An IDE with an integrated terminal.
- Windows 11, a supported macOS release, or a supported Linux distribution.
- Node.js 22 or newer.
- Git.
- Internet access for provider authentication and model calls.
- Installed and authenticated Anthropic, OpenAI, and supported Google command-line tools.
- An optional installed and authenticated Grok CLI for xAI support.

Provider installation remains an explicit user action. The guide links to official installation and authentication instructions and explains the expected success output for each verification step.

## Documentation Set

The public repository includes:

- `README.md`: product purpose, advantages, quick start, and concise example.
- `docs/installation.md`: prerequisites, provider-specific setup, Codex/Claude/Gemini plugin installation, operating-system instructions, updates, and uninstall.
- `docs/usage.md`: initialization, role assignment, profiles, reconfiguration, and recovery.
- `docs/roles.md`: Architect, Auditor, Visionary, and coordinator contracts.
- `docs/model-catalog.md`: discovery sources, status meanings, capability filtering, and lifecycle policy.
- `docs/security.md`: credential boundary, context disclosure, logging, redaction, and vulnerability reporting.
- `docs/troubleshooting.md`: doctor results and provider-specific recovery paths.
- `CONTRIBUTING.md`: development setup, tests, catalog updates, and adapter requirements.
- `SECURITY.md`: supported versions and private vulnerability reporting process.
- `CHANGELOG.md`: user-visible changes.
- `LICENSE`: MIT License terms for public use, modification, and distribution.

Documentation must not imply sponsorship or affiliation with Anthropic, OpenAI, Google, or xAI. Provider names and marks are used only to identify compatibility.

## Verification Strategy

### Skill RED-GREEN-REFACTOR

Before writing the new skill, behavior scenarios run without it and record baseline failures. The minimum scenarios are:

1. Invocation in an unconfigured project.
2. Selection of a documented but account-inaccessible model.
3. Attempted same-provider Architect and Auditor assignment.
4. A multimodal task requiring the Visionary.
5. A consequential code change requiring Auditor review.
6. Repeated provider or audit failure reaching a bounded stop.

The same scenarios run after the skill is written. Any new rationalization or incorrect output shape becomes a targeted skill rule and regression scenario.

### Automated Tests

- Unit tests cover configuration schema, migrations, role constraints, model ranking, lifecycle filtering, redaction, command construction, and error normalization.
- Provider adapter contract tests use controlled executable fixtures to exercise process boundaries without real credentials or charges.
- Integration tests run the wizard and workflows in temporary Git repositories.
- Security tests cover argument injection, path traversal, unsafe file scope, environment leakage, log redaction, and unauthorized Auditor writes.
- Cross-platform CI runs on Windows, macOS, and Linux with supported Node.js versions.
- Opt-in live provider smoke tests run only on explicitly configured developer machines and are excluded from public CI.

### Release Gates

Version 1 is releasable only when:

1. Clean installation succeeds on Windows, macOS, and Linux.
2. `doctor` reports supported installation, authentication, and model states accurately.
3. First-use setup succeeds in a fresh Git repository.
4. Unsupported or inaccessible models never trigger silent fallback.
5. The Auditor cannot modify project files under default policy.
6. No credentials or full prompt contents are written under default retention.
7. Focused, Standard, and Full Council workflows pass end-to-end tests.
8. Unavailable providers produce actionable recovery choices.
9. A new user can complete setup using only public documentation.
10. The skill behavior scenarios pass after documented baseline failures.

## Rollout Strategy

### Phase 1: Local Alpha

Build the CLI foundation, configuration, three required provider adapters, Google dual-backend support, wizard, and skill. Exercise the current Windows environment first, then run cross-platform CI. The observable outcome is a complete Standard workflow in a temporary project using configured provider tools.

### Phase 2: Public Prerelease

Publish source and an npm prerelease. Validate installation with fresh user profiles on all supported operating systems. Collect issues through GitHub only; no product telemetry is introduced. The observable outcome is successful independent installation and a complete first project run using public documentation.

### Phase 3: Version 1

Close release-gate defects, freeze the configuration schema for version 1, publish the stable npm package, and tag the repository. The observable outcome is repeatable installation, configuration, execution, review, and uninstall from the published artifacts.

### Rollback

A failed release is deprecated in npm and replaced with the last known-good version. Users can install that version explicitly. `three-aimigos uninstall` removes the shared skill but preserves project configuration by default. Configuration migrations retain a backup before modifying user data, and the CLI refuses to downgrade a project schema it cannot safely interpret.

## Risks and Mitigations

| Risk | Impact | Likelihood | Mitigation | Contingency |
|---|---|---:|---|---|
| Provider model catalogs change | High | High | Adapter discovery, versioned official metadata, lifecycle states, and refresh command | Mark stale entries `Known` or `Unavailable` and require reconfiguration |
| Provider CLI commands or output formats change | High | High | Version detection, adapter contracts, structured output where available, and fixture tests | Disable only the affected adapter and publish a compatibility update |
| Account access cannot be checked without spending quota | Medium | High | Distinguish `Known` from `Verified` and request consent before probes | Let the user defer verification and block execution until confirmed |
| Provider usage creates unexpected charges | High | Medium | Disclose access method and expected calls, cap retries, and avoid background work | Stop at the configured call cap and return control to the user |
| Sensitive context reaches an unnecessary provider | High | Medium | Role-specific context minimization and notices for broad transfers | Stop the run, preserve sanitized metadata, and provide cleanup guidance |
| Same-provider review repeats the Architect's blind spots | Medium | Medium | Require a cross-provider Auditor by default | Record reduced independence and require explicit override |
| Windows, macOS, and Linux process behavior diverges | High | Medium | Shell-free process spawning and cross-platform CI | Disable affected command path and provide a documented manual recovery |
| Provider terms restrict automation or account use | High | Low | Use provider-owned CLIs and documented authentication; do not proxy credentials | Disable the affected integration until a compliant path is documented |
| Public branding implies provider affiliation | Medium | Low | Compatibility-only naming and explicit non-affiliation language | Revise branding or assets before release |

## Success Metrics

- All release gates pass on every supported operating system.
- Every role invocation records the exact provider and model used.
- Every unavailable-model scenario ends without silent substitution.
- Every default Auditor run is read-only in automated tests.
- Secret-detection tests find zero credential values in generated project files and default run records.
- Every model recommendation includes a machine-readable rationale and availability state.
- A fresh user can install, run `doctor`, initialize a project, and complete a Standard workflow using only the published guide.
- The project incurs no hosted infrastructure cost in version 1.

## Approved Decisions

- Interaction model: IDE Agent Skill plus terminal setup wizard.
- Public product form: multi-host plugin containing one shared Agent Skill and the orchestration CLI.
- Interface: terminal-based interactive wizard.
- Required providers: Anthropic, OpenAI, and Google.
- Optional provider: xAI/Grok.
- Catalog behavior: verified catalog with honest availability states and refresh support.
- Initialization: first-use bootstrap with persistent project configuration.
- Architecture: TypeScript orchestration CLI plus Codex, Claude, and Gemini manifests around one cross-runtime skill.
- Roles: Architect, Auditor, and Visionary.
- Default workflow: Standard.
- Review independence: cross-provider Auditor required by default.
- Storage: commit-safe project configuration plus ignored machine state and run summaries.
- Telemetry: none in version 1.
- Hosted services: none in version 1.
- Source repository: `https://github.com/iambigd60/The-Three-AImigos`, public before the first prerelease.

## Official Compatibility References

- Claude Code model configuration: https://code.claude.com/docs/en/model-config
- Claude model overview: https://platform.claude.com/docs/en/about-claude/models/overview
- OpenAI model catalog: https://developers.openai.com/api/docs/models/all
- Gemini CLI model selection: https://github.com/google-gemini/gemini-cli/blob/main/docs/cli/model.md
- Google transition to Antigravity CLI: https://github.com/google-gemini/gemini-cli/discussions/27274
- Antigravity CLI: https://github.com/google-antigravity/antigravity-cli
- xAI CLI reference: https://docs.x.ai/build/cli/reference
- xAI model API: https://docs.x.ai/developers/rest-api-reference/inference/models
- Claude Code plugins: https://code.claude.com/docs/en/plugins
- Gemini CLI extensions: https://github.com/google-gemini/gemini-cli/blob/main/docs/extensions/index.md
