# The Three AImigos 1.1.0-beta.5

`v1.1.0-beta.5` corrects isolated model verification across Codex, Claude Code, and Gemini CLI during `three-aimigos init`.

## What changed

- Explicitly approved Codex probes can run from the isolated non-repository directory used for verification.
- Explicitly approved Gemini probes use the CLI's probe-only `--skip-trust` option in that isolated workspace.
- Codex, Claude, and Gemini verification probes now allow up to 60 seconds for high-reasoning models.
- Normal provider workflow invocations retain their existing repository and workspace protections.
- A failed approved probe explains that verification failed and that no configuration was saved instead of returning only `Error: command failed`.
- The 46-model catalog remains unchanged.

## Install or update

Authorized collaborators can download and install the release assets:

```powershell
gh release download v1.1.0-beta.5 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.5.tgz" --pattern "SHA256SUMS.txt"
npm install -g .\the-three-aimigos-1.1.0-beta.5.tgz
three-aimigos --version
```

Then initialize from the target project:

```powershell
Set-Location C:\path\to\your-project
three-aimigos init
```

The wizard asks before every potentially billable verification probe. A successful initialization writes `.three-aimigos\config.json`; a failed or declined probe writes no configuration.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.5/docs/quick-install.md).

The repository and release remain private, and the npm package is not published.
