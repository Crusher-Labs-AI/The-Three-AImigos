# Changelog

All notable project changes will be recorded here.

## [Unreleased]

### Added

- A non-billable prerequisite diagnostic available as `npm run prerequisites` or `three-aimigos prerequisites`, with actionable checks for Node.js, Git, the three core provider CLIs, and optional Grok Build.
- Public README with an accurate private-repository and unpublished-prerelease status.
- Installation guidance for Codex, Claude Code, Gemini CLI, local receipt-backed host integrations, and future host-native distribution.
- Complete CLI, roles, profiles, model catalog, security, privacy, recovery, troubleshooting, contribution, and vulnerability-reporting documentation.
- Offline documentation contract tests covering commands, installation routes, model IDs, safety wording, source links, and legacy-brand exclusions.
- Host activation and verification steps for local skills, Claude marketplace plugins, and Gemini extensions.
- Npm package contents for every guide linked from the packaged README.

### Corrected

- Clarified that executable workflows currently require whole-repository permission and that `--path` cannot execute provider work.
- Marked Google Antigravity as detection-only and non-selectable.
- Defined the Visionary boundary as no project mutation without claiming that provider hosts cannot perform terminal reads.
- Documented `models refresh --allow-probe` as transient diagnostic verification that does not persist or configure roles.

### Release status

- `the-three-aimigos@next` is not yet published.
- The GitHub repository remains private.
- No provider live smoke, public release, or general-availability claim is part of this documentation milestone.

## [0.2.0-alpha.0] - Planned

The planned first prerelease contains the TypeScript CLI, shared Agent Skill, multi-host manifests, provider adapters, catalog and configuration layers, bounded orchestration, redacted records, receipt-backed installation, and fixture-backed verification. This version is not a published release until the later release gates complete.

[Unreleased]: https://github.com/iambigd60/The-Three-AImigos/commits/codex/three-aimigos-v1
