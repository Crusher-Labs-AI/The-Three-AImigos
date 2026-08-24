# The Three AImigos 1.1.0-beta.9

`v1.1.0-beta.9` corrects the model-access failure that persisted after beta 8.

## Root cause

The OpenAI probe completed successfully. Initialization then advanced to the selected Claude auditor, where the Anthropic adapter rejected Claude Code's valid JSON result because it did not contain a top-level `model` field. Claude Code 2.1.232 reports model usage through `modelUsage` instead, so the valid response was incorrectly classified as malformed.

## What changed

- Claude Code success responses no longer require a top-level `model` field.
- Verification requires the selected model to appear in Claude Code's `modelUsage` evidence; auxiliary models may also appear.
- Verification fails closed when Claude Code explicitly reports a different model, `modelUsage` omits the selected model, model evidence is absent, or the probe response is not exactly `OK`.
- If a selected model cannot be verified, `init` now names the model and provider in the error while saving no configuration.

## Install or update on Windows

```powershell
cd $HOME\Downloads
gh release download v1.1.0-beta.9 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.9.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.9.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.9`. Then initialize from the target project:

```powershell
cd C:\path\to\your-project
three-aimigos init
```

A successful initialization writes `.three-aimigos\config.json`. A failed, canceled, or declined probe writes no configuration. Model-access probes may be billable.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.9/docs/quick-install.md).

## Verification performed for this release

- Red-green regression coverage using Claude Code's real JSON result field set.
- Fail-closed coverage for explicit and `modelUsage` substitute models, missing model evidence, and non-exact probe output.
- Red-green CLI coverage for provider-specific model verification errors.
- Type checking, linting, build, and complete automated test suite.
- Browser dashboard tests.
- Clean npm package creation and isolated installation smoke checks.
- Release-asset checksum verification.

One user-authorized Claude debugging session was used to diagnose this release. No additional live provider probe was made during automated verification.
