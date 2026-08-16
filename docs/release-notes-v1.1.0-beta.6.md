# The Three AImigos 1.1.0-beta.6

`v1.1.0-beta.6` corrects Codex model verification on Windows when `codex exec` finishes the model turn but remains open during process cleanup.

## What changed

- A clean Codex JSONL stream containing one final assistant response and `turn.completed` now verifies successfully even if the Windows process later reaches the cleanup timeout.
- Cancellations, provider errors, incomplete turns, malformed streams, and normal nonzero exits still fail verification.
- The regression coverage matches Codex CLI `0.147.0` using `gpt-5.6-sol`.

This correction is limited to interpreting an already completed Codex turn. It does not bypass model verification, weaken read-only probe settings, or add a fallback model.

## Install or update on Windows

From PowerShell or the VS Code Terminal:

```powershell
cd $HOME\Downloads
gh release download v1.1.0-beta.6 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.6.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.6.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.6`. Then initialize from the target project:

```powershell
cd C:\path\to\your-project
three-aimigos init
```

The wizard asks before every potentially billable verification probe. A successful initialization writes `.three-aimigos\config.json`; a failed or declined probe writes no configuration.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.6/docs/quick-install.md).

## Verification performed for this release

- Type checking, linting, build, and automated tests.
- Browser dashboard tests.
- Clean npm package creation and isolated installation smoke checks.
- Release-asset checksum verification.

Release preparation does not make live provider or potentially billable model calls.
