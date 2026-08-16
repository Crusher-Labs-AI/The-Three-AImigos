# The Three AImigos 1.1.0-beta.1

Release date: 2026-08-15

`v1.1.0-beta.1` is the first packaged GitHub prerelease of The Three AImigos. It is prepared for authorized collaborator testing from the private repository. It is not an npm release and is not available to the general public while the repository remains private.

## Install

Follow the corrected [Windows Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/b186591b2e3bc30514255c59d75056c0bda83218/docs/quick-install.md), which explicitly identifies the required directory for every phase. Authorized users download these assets with an authenticated GitHub CLI session:

- `the-three-aimigos-1.1.0-beta.1.tgz`
- `SHA256SUMS.txt`

```powershell
gh release download v1.1.0-beta.1 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.1.tgz" --pattern "SHA256SUMS.txt"
```

Verify the SHA-256 value before running `npm install -g .\the-three-aimigos-1.1.0-beta.1.tgz`.

The direct public GitHub asset URL is only usable after the repository is public:

`https://github.com/iambigd60/The-Three-AImigos/releases/download/v1.1.0-beta.1/the-three-aimigos-1.1.0-beta.1.tgz`

The npm package is not published. `npm install -g the-three-aimigos@next` remains a future release route.

## Included

- Three-role orchestration through Architect, Auditor, and Visionary assignments.
- Focused, Standard, and Full Council profiles with explicit context and provider-call disclosure.
- Claude Code, Codex, and Gemini CLI adapters with explicit model availability and no silent fallback.
- Receipt-backed installation for Codex, Claude Code, and Gemini CLI host skills.
- Redacted project configuration, run summaries, workflow activity, and provider health reporting.
- A local-only, session-key protected, read-only dashboard with Live Run, Run History, Provider Health, and Configuration views.
- Snapshot publication rejects linked or replaced project paths and verifies atomic writes remain inside the physical project root.
- Live snapshots respect retention policy: `none` writes no dashboard or run records, while `summary` and `full` enable Live Run and Run History data.
- Visible dashboards discover future runs after empty or terminal states, and refresh history, provider health, and configuration when their tabs are activated.
- Provider-call status reports dispatched, completed, and failed calls without treating conditional planned calls as unfinished work.
- Dashboard token usage labeled as exact, partial estimate, pending, or not reported without inventing missing values.
- Complete Windows installation, PATH recovery, update, uninstall, usage, security, and troubleshooting documentation.

## Release assets

The npm tarball contains the compiled `dist` CLI, the shared skill and host manifests, `scripts/setup-path.ps1`, `assets/dashboard/*`, the README image, and every public guide linked by the packaged README.

## Important beta limits

- The repository and release are private, so only authorized collaborators can download assets.
- The npm package is not published.
- Claude Code, Codex, and Gemini CLI are all required and must be authenticated locally. Grok is optional.
- Executable provider workflows require explicit `--whole-repository`; path-only starts fail closed before provider calls.
- Provider probes and workflows may consume subscriptions, credits, or API charges.
- The dashboard does not add telemetry and does not host workflow content, but provider CLIs transmit permitted context under their own policies.
- Redaction is defense in depth. Do not include credentials or unnecessary confidential material.

The Three AImigos is not affiliated with Anthropic, OpenAI, Google, or xAI.
