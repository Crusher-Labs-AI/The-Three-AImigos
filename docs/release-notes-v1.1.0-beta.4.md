# The Three AImigos 1.1.0-beta.4

`v1.1.0-beta.4` corrects Codex model verification during `three-aimigos init`.

## What changed

- Explicitly approved Codex probes can now run from the isolated temporary directory used to keep project instructions and hooks out of model-access verification.
- The Codex verification timeout is now 60 seconds, accommodating high-reasoning settings such as `xhigh`.
- Normal Codex workflow invocations retain the standard Git repository check.
- A failed approved probe now explains that verification failed and that no configuration was saved instead of returning only `Error: command failed`.
- The 46-model catalog remains unchanged.

## Install or update

Authorized collaborators can download and install the release assets:

```powershell
gh release download v1.1.0-beta.4 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.4.tgz" --pattern "SHA256SUMS.txt"
npm install -g .\the-three-aimigos-1.1.0-beta.4.tgz
three-aimigos --version
```

Then initialize from the target project:

```powershell
Set-Location C:\path\to\your-project
three-aimigos init
```

The wizard asks again before each potentially billable verification probe. A successful initialization writes `.three-aimigos\config.json`; a failed or declined probe writes no configuration.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.4/docs/quick-install.md).

The repository and release remain private, and the npm package is not published.
