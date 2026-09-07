![The Three AImigos collaboration workflow](docs/assets/three-aimigos-social-1280x640.png)

# The Three AImigos

The Three AImigos coordinates several provider-owned AI command-line tools through three deliberately different roles: the Architect, the Auditor, and the Visionary. One shared Agent Skill teaches Codex, Claude Code, or Gemini CLI when to use the workflow; the `three-aimigos` CLI owns project configuration, model selection, context boundaries, provider invocation, handoffs, and recovery reporting.

> **Release status:** `v1.1.0-beta.17` is built, committed, and tagged; its private GitHub prerelease upload awaits explicit publication approval. The beta.17 download commands below are staged for that upload and are not live yet. `v1.1.0-beta.16` remains the latest downloadable private prerelease. The npm package is not published.

**[Install the beta from start to finish on Windows](docs/quick-install.md)**

## Why three roles?

- **Architect:** analyzes and, when allowed, implements the requested work.
- **Auditor:** independently reviews evidence, remains read-only, and is the only role that can return an approval verdict.
- **Visionary:** researches alternatives and analyzes accessible multimodal context. The Visionary cannot approve work.

The profiles scale that separation from one selected role to all three. Provider and model assignments are explicit, and there is no silent fallback to a different model or provider.

## Installation routes

Authorized collaborators install the private GitHub prerelease with an authenticated GitHub CLI session:

```powershell
gh release download v1.1.0-beta.17 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.17.tgz" --pattern "SHA256SUMS.txt"
npm install -g .\the-three-aimigos-1.1.0-beta.17.tgz
```

Verify the tarball against `SHA256SUMS.txt` before installation. The complete [Quick Install](docs/quick-install.md) provides the exact checksum and PATH steps. The direct public GitHub command works only after the repository is public:

```powershell
npm install -g https://github.com/iambigd60/The-Three-AImigos/releases/download/v1.1.0-beta.17/the-three-aimigos-1.1.0-beta.17.tgz
```

Contributors working from an authorized source checkout must build and link from that checkout, not from the project where they intend to use the skill:

```powershell
Set-Location "C:\path\to\The-Three-AImigos"
npm ci
npm run build
npm link
```

`npm install -g the-three-aimigos@next` is not yet published. Host-native plugin and extension routes are separate distribution mechanisms and do not replace the CLI executable. See [Installation](docs/installation.md) for provider prerequisites, contributor source steps, marketplace commands, exact integration destinations, and host activation checks.

## Quick install

### Requirements

- Node.js 22 or later, npm, and Git.
- Access to at least three of these provider CLIs: **Claude Code**, **Codex (ChatGPT)**, **Gemini CLI**, and **Grok Build**.
- After initialization, every provider assigned to a role is required; unselected providers are optional. Grok can replace Gemini or another unselected provider in a configured lineup.
- Provider CLI access and model probes can consume a subscription, credits, or API charges.

Install and authenticate the provider CLIs, then follow the private-release download and checksum steps in the [Quick Install](docs/quick-install.md). After the verified tarball is installed:

```powershell
three-aimigos --version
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

Run `three-aimigos prerequisites` before `init` to check Node.js, Git, and all four supported provider CLIs. Before initialization, any three usable provider CLIs satisfy the provider requirement. In an initialized project, the command derives required providers from `.three-aimigos/config.json`, so unselected providers do not block the project. From an unlinked repository checkout, use `npm run prerequisites` instead. The diagnostic only runs local version and sign-in checks; it does not invoke models or make billable probes. Before `init`, `doctor` can correctly report that configuration is unavailable; follow its recovery instruction, initialize the project, and run it again. During `init`, select the **Standard** profile for the example above. See [how to invoke a workflow](docs/usage.md#invoke-the-three-aimigos) for Focused, Standard, and Full Council commands.

## Local dashboard

From an initialized target project, run:

```powershell
three-aimigos dashboard
```

The local-only, session-key protected, read-only dashboard stays attached to that terminal. Keep it open and run workflows from a second terminal. It does not add telemetry, does not host your work, and does not call providers. Token usage is labeled **exact**, **partial estimate**, **pending**, or **not reported** so missing provider data is never presented as zero.

`--whole-repository` is currently required for executable provider workflows. Although the CLI signature retains `--path <path>` as a future-compatible interface, path-only starts fail closed before provider calls because the configured provider command surfaces cannot enforce a narrow manifest. Do not broaden a request merely to bypass that limitation. Executable starts visibly disclose whole-repository context, expected provider calls, and coordination handoffs before they occur.

`three-aimigos models refresh --allow-probe` is a potentially billable, transient diagnostic. Its verification result is not persisted and does not configure role assignments; use `init` or `configure` for assignments.

All access probes use a fresh temporary working directory, so they do not load the target repository's instructions. Claude suppresses setting sources and MCP servers, Codex ignores user configuration and rules, and Grok runs verbatim without memory or MCP meta-tools. The same provider isolation is applied to workflow calls. Gemini CLI may still apply its user-level configuration. On Windows, an exact temporary final-message receipt can prove access when Codex completes the turn but its process remains alive until the 120-second cleanup timeout; the receipt is then deleted.

## Privacy and cost

Three AImigos does not add telemetry and does not host your work. It launches local provider CLIs, so prompts and permitted context are handled under each provider's account, product, and data policies. Provider usage may consume subscriptions, credits, or API charges. Do not put credentials in project configuration or prompts.

Current CLI starts write redacted summaries under `.three-aimigos/runs/`. The lower-level full-record path requires explicit per-run confirmation and is not exposed by the current `start` command. Redaction is defense in depth, not permission to include secrets.

The Three AImigos project is independent and is not affiliated with Anthropic, OpenAI, Google, or xAI. Provider names identify compatibility only.

## Documentation

- [Quick Install for Windows](docs/quick-install.md)
- [Installation on macOS](docs/mac-install.md)
- [Installation](docs/installation.md)
- [Usage and CLI reference](docs/usage.md)
- [Roles and profiles](docs/roles.md)
- [Model catalog](docs/model-catalog.md)
- [Security and privacy](docs/security.md)
- [Troubleshooting](docs/troubleshooting.md)
- [Release notes for 1.1.0-beta.17](docs/release-notes-v1.1.0-beta.17.md)
- [Contributing](CONTRIBUTING.md)
- [Security policy](SECURITY.md)
- [Changelog](CHANGELOG.md)
- [MIT license](LICENSE)
