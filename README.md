![The Three AImigos collaboration workflow](docs/assets/three-aimigos-social-1280x640.png)

# The Three AImigos

The Three AImigos coordinates several provider-owned AI command-line tools through three deliberately different roles: the Architect, the Auditor, and the Visionary. One shared Agent Skill teaches Codex, Claude Code, or Gemini CLI when to use the workflow; the `three-aimigos` CLI owns project configuration, model selection, context boundaries, provider invocation, handoffs, and recovery reporting.

> **Release status:** This repository is still private and `the-three-aimigos@next` is not yet published. The public npm command shown below is the future prerelease route, not an installation that works today. Repository collaborators can build and link the CLI from an authorized checkout.

## Why three roles?

- **Architect:** analyzes and, when allowed, implements the requested work.
- **Auditor:** independently reviews evidence, remains read-only, and is the only role that can return an approval verdict.
- **Visionary:** researches alternatives and analyzes accessible multimodal context. The Visionary cannot approve work.

The profiles scale that separation from one selected role to all three. Provider and model assignments are explicit, and there is no silent fallback to a different model or provider.

## Installation routes

After the prerelease is published, the canonical npm route will be:

```powershell
npm install -g the-three-aimigos@next
```

To work from this repository today, open a terminal in an authorized Three AImigos source checkout. Do not run these commands from the project where you intend to use the skill.

```powershell
Set-Location "C:\path\to\The-Three-AImigos"
npm ci
npm run build
npm link
```

Host-native plugin and extension routes are separate distribution mechanisms. They do not replace the CLI executable. See [Installation](docs/installation.md) for provider prerequisites, current repository steps, future marketplace commands, exact integration destinations, and host-specific activation checks.

## Quick install

### Requirements

- Node.js 22 or later, npm, and Git.
- Accounts with access to **Claude Code**, **Codex (ChatGPT)**, and **Gemini CLI**. These are the three core providers required by the current runtime; install and authenticate all three before initialization.
- **Grok Build** is optional. Its CLI can be installed for future xAI use, but it does not replace one of the three core providers in the current release.
- Provider CLI access and model probes can consume a subscription, credits, or API charges.

Install and authenticate the provider CLIs using the [step-by-step installation guide](docs/installation.md#install-the-provider-clis). Build and link the CLI from the Three AImigos source checkout:

```powershell
Set-Location "C:\path\to\The-Three-AImigos"
npm ci
npm run build
npm link
three-aimigos prerequisites
three-aimigos install --host all
```

Then change to the project where you want to use Three AImigos:

```powershell
Set-Location "C:\path\to\your-project"
three-aimigos init
three-aimigos doctor
three-aimigos status
three-aimigos start "Review the current change and implement the accepted fixes" --whole-repository --material --acceptance "Tests pass"
```

Run `three-aimigos prerequisites` before `init` to check Node.js, Git, all three core provider CLIs, and optional Grok Build. From an unlinked repository checkout, use `npm run prerequisites` instead. The diagnostic only runs local version and sign-in checks; it does not invoke models or make billable probes. Before `init`, `doctor` can correctly report that configuration is unavailable; follow its recovery instruction, initialize the project, and run it again. During `init`, select the **Standard** profile for the example above. See [how to invoke a workflow](docs/usage.md#invoke-the-three-aimigos) for Focused, Standard, and Full Council commands.

`--whole-repository` is currently required for executable provider workflows. Although the CLI signature retains `--path <path>` as a future-compatible interface, path-only starts fail closed before provider calls because the configured provider command surfaces cannot enforce a narrow manifest. Do not broaden a request merely to bypass that limitation. Executable starts visibly disclose whole-repository context, expected provider calls, and coordination handoffs before they occur.

`three-aimigos models refresh --allow-probe` is a potentially billable, transient diagnostic. Its verification result is not persisted and does not configure role assignments; use `init` or `configure` for assignments.

All access probes use a fresh temporary working directory, so they do not load the target repository's instructions, configuration, hooks, or plugins. Provider user-level configuration can still apply.

## Privacy and cost

Three AImigos does not add telemetry and does not host your work. It launches local provider CLIs, so prompts and permitted context are handled under each provider's account, product, and data policies. Provider usage may consume subscriptions, credits, or API charges. Do not put credentials in project configuration or prompts.

Current CLI starts write redacted summaries under `.three-aimigos/runs/`. The lower-level full-record path requires explicit per-run confirmation and is not exposed by the current `start` command. Redaction is defense in depth, not permission to include secrets.

The Three AImigos project is independent and is not affiliated with Anthropic, OpenAI, Google, or xAI. Provider names identify compatibility only.

## Documentation

- [Installation](docs/installation.md)
- [Usage and CLI reference](docs/usage.md)
- [Roles and profiles](docs/roles.md)
- [Model catalog](docs/model-catalog.md)
- [Security and privacy](docs/security.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Changelog](CHANGELOG.md)
- [MIT license](LICENSE)
