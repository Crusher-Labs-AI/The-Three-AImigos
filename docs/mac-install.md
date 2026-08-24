# The Three AImigos: macOS Installation

This guide installs The Three AImigos `v1.1.0-beta.16` on macOS from the private GitHub prerelease.

Use macOS Terminal or the VS Code terminal. Run the machine setup commands from your home directory. Run initialization, diagnostics, the dashboard, and workflows from the root of the project where you want to use The Three AImigos.

## Requirements

The Three AImigos requires:

- A supported macOS release
- Node.js 22 or newer
- npm
- Git
- GitHub CLI access to the private repository
- At least three installed and authenticated provider CLIs from Claude Code, Codex, Gemini CLI, and Grok Build

Installing all four provider CLIs is recommended because it gives the configuration wizard the widest choice of providers and models. After a project is initialized, every provider assigned to a role is required and unselected providers are optional.

Provider commands may use subscriptions, credits, or API charges. Installation and `three-aimigos prerequisites` do not invoke models. The interactive `init` flow asks for approval before potentially billable model-access probes.

## 1. Install macOS Developer Tools

Open Terminal or a VS Code terminal and start from your home directory:

```bash
cd ~
xcode-select --install
```

If the command reports that the tools are already installed, continue to the next step.

## 2. Install Homebrew, Node.js, Git, and GitHub CLI

If Homebrew is not installed, install it with the command published at [brew.sh](https://brew.sh/):

```bash
/bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
```

Follow the installer's displayed **Next steps** to add Homebrew to your `PATH`. Then install Node.js 24 LTS, Git, and GitHub CLI:

```bash
brew install node@24 git gh

grep -qxF 'export PATH="$(brew --prefix node@24)/bin:$PATH"' ~/.zshrc \
  || echo 'export PATH="$(brew --prefix node@24)/bin:$PATH"' >> ~/.zshrc

source ~/.zshrc
```

Verify the tools:

```bash
node --version
npm --version
git --version
gh --version
```

The Node.js version must be `v22` or newer. See the [Node.js downloads](https://nodejs.org/en/download) and [GitHub CLI macOS installation](https://github.com/cli/cli/blob/trunk/docs/install_macos.md) documentation for alternative installation routes.

## 3. Install the Provider CLIs

Install Codex, Claude Code, Gemini CLI, and Grok Build:

```bash
npm install -g @openai/codex
curl -fsSL https://claude.ai/install.sh | bash
npm install -g @google/gemini-cli
curl -fsSL https://x.ai/cli/install.sh | bash
```

Official provider instructions:

- [OpenAI Codex CLI](https://developers.openai.com/codex/cli/)
- [Claude Code](https://code.claude.com/docs/en/quickstart)
- [Gemini CLI](https://github.com/google-gemini/gemini-cli/blob/main/docs/get-started/index.md)
- [xAI Grok Build](https://github.com/xai-org/grok-build)

## 4. Configure the zsh PATH

Add the native provider and npm executable directories to the macOS zsh configuration. The check prevents the same line from being added more than once:

```bash
PROFILE_LINE='export PATH="$HOME/.local/bin:$HOME/.grok/bin:$(npm config get prefix)/bin:$PATH"'
grep -qxF "$PROFILE_LINE" ~/.zshrc || printf '\n%s\n' "$PROFILE_LINE" >> ~/.zshrc
source ~/.zshrc
hash -r
```

Close and reopen VS Code after changing the `PATH` so new integrated terminals inherit it.

## 5. Authenticate the Providers

Start each provider CLI and follow its browser or terminal sign-in flow:

```bash
codex
claude
gemini
grok login
```

When Codex starts for the first time, select **Sign in with ChatGPT**. Gemini normally offers **Sign in with Google**. Exit each interactive CLI after authentication, then verify the installation and sign-in state:

```bash
codex --version
codex login status

claude --version
claude auth status

gemini --version

grok --version
grok models
```

`grok models` must report that you are logged in and list the model you intend to assign. Gemini CLI does not expose a separate safe authentication-status command, so running `gemini` once is its authentication check.

## 6. Download the Private Beta

Create a dedicated release directory. Do not run these commands from a target project repository:

```bash
mkdir -p ~/Downloads/three-aimigos-install
cd ~/Downloads/three-aimigos-install
```

Authenticate GitHub CLI with an account authorized for the private repository:

```bash
gh auth login --web
gh auth status
```

Download the release tarball and checksum file:

```bash
gh release download v1.1.0-beta.16 \
  --repo iambigd60/The-Three-AImigos \
  --pattern 'the-three-aimigos-1.1.0-beta.16.tgz' \
  --pattern 'SHA256SUMS.txt' \
  --clobber
```

The release is available at [v1.1.0-beta.16](https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.16). Because the repository is private, the page and assets require an authorized GitHub account.

## 7. Verify and Install the Release

Verify the tarball before installing it:

```bash
shasum -a 256 -c SHA256SUMS.txt
```

Expected result:

```text
the-three-aimigos-1.1.0-beta.16.tgz: OK
```

The expected tarball SHA-256 is:

```text
2b69433758269c0cf57dcb28c9e31a5b48f22655a68f64fa40284ba8991f12e4
```

Install the verified local tarball:

```bash
npm install -g ./the-three-aimigos-1.1.0-beta.16.tgz
three-aimigos --version
```

Expected version:

```text
1.1.0-beta.16
```

## 8. Check Prerequisites and Install Host Skills

Run the non-billable prerequisite check:

```bash
three-aimigos prerequisites
```

Before project initialization, at least three providers must be usable. Correct any required installation, `PATH`, or authentication issue before continuing.

Preview and install the shared skill for Codex, Claude Code, and Gemini CLI:

```bash
three-aimigos install --host all --dry-run
three-aimigos install --host all
```

The host skills are installed under the current macOS user's home directory:

| Host | Default destination |
| --- | --- |
| Codex | `~/.codex/skills/the-three-aimigos` |
| Claude Code | `~/.claude/skills/the-three-aimigos` |
| Gemini CLI | `~/.gemini/skills/the-three-aimigos` |

Grok is a supported role provider, but it is not a host-skill destination. Restart Codex and Claude Code after installation. In Gemini CLI, restart the session or run `/skills reload`, then use `/skills list` to confirm that `the-three-aimigos` appears.

## 9. Initialize a Target Project

Change to the root of the project where you want to use The Three AImigos. Replace the example path with the real project path:

```bash
cd ~/Projects/your-project
git rev-parse --show-toplevel
```

The second command should print the project root you intended to configure. Initialize the project and run diagnostics:

```bash
three-aimigos init
three-aimigos doctor
three-aimigos status
```

The interactive wizard lets you select models for the Architect, Auditor, and Visionary roles, select a workflow profile, and approve model-access verification. Configuration is saved to `.three-aimigos/config.json` only after the selected assignments verify.

A ready project begins with:

```text
Three AImigos doctor: Healthy
Configuration: healthy
```

## 10. Launch the Dashboard

From the initialized project, start the dashboard in one terminal:

```bash
cd ~/Projects/your-project
three-aimigos dashboard
```

The dashboard opens in the default browser and stays attached to that terminal. Keep it running to watch role activity, provider health, run history, configuration, and token reporting. Press `Ctrl+C` to stop it.

## 11. Run a Workflow

Open a second terminal in the same initialized project:

```bash
cd ~/Projects/your-project

three-aimigos start \
  "Review the current change and implement the accepted fixes" \
  --whole-repository \
  --material \
  --acceptance "Tests pass"
```

Executable workflows currently require explicit `--whole-repository` permission. The CLI displays the expected provider calls and context disclosure before dispatching work.

## Troubleshooting

If a command is not found, reload zsh and inspect command resolution:

```bash
source ~/.zshrc
hash -r

command -v node
command -v codex
command -v claude
command -v gemini
command -v grok
command -v three-aimigos
```

If a provider is unavailable or requires authentication, repair that provider and rerun:

```bash
three-aimigos prerequisites
three-aimigos doctor
```

If this Mac previously had the older hand-written Claude router at `~/.claude/skills/three-aimigos`, rename it before restarting Claude Code so it cannot conflict with the packaged skill:

```bash
if [ -d "$HOME/.claude/skills/three-aimigos" ]; then
  mv "$HOME/.claude/skills/three-aimigos" \
    "$HOME/.claude/skills/three-aimigos.legacy.disabled.$(date +%Y%m%d%H%M%S)"
fi
```

Do not rename the packaged `~/.claude/skills/the-three-aimigos` directory.
