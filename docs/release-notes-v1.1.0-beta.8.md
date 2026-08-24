# The Three AImigos 1.1.0-beta.8

`v1.1.0-beta.8` corrects the Windows Codex access-verification failure that remained in beta 7.

## What changed

- Codex access probes now request a dedicated final-message receipt with `--output-last-message`.
- If Windows cleanup keeps `codex exec` alive through the 120-second timeout, an exact `OK` receipt can prove the already-completed model turn when JSONL is empty or syntactically valid but incomplete.
- The receipt cannot override cancellation, fatal provider events, syntactically malformed JSONL, invalid event ordering, duplicate or conflicting agent messages, an observed-model mismatch, or a non-exact response.
- Each probe uses a unique receipt inside its isolated temporary directory. The file is deleted after validation.
- Normal Three AImigos workflows still treat timeouts and nonzero provider exits as failures.

The user-approved probe still makes one potentially billable model request. It remains read-only, uses the exact selected model, ignores Codex user configuration and rules, runs outside the target repository, and has no fallback model.

## Install or update on Windows

```powershell
cd $HOME\Downloads
gh release download v1.1.0-beta.8 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.8.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.8.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.8`. Then initialize from the target project:

```powershell
cd C:\path\to\your-project
three-aimigos init
```

On affected Windows installations, leave the command running for the complete 120-second Codex cleanup window. A successful initialization writes `.three-aimigos\config.json`; a failed, canceled, or declined probe writes no configuration.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.8/docs/quick-install.md).

## Verification performed for this release

- Red-green Codex receipt regressions covering empty and incomplete JSONL after timeout.
- Fail-closed receipt tests for cancellation, fatal events, malformed JSONL, duplicate messages, model mismatch, and non-exact output.
- Type checking, linting, build, and complete automated test suite.
- Browser dashboard tests.
- Clean npm package creation and isolated installation smoke checks.
- Release-asset checksum verification.

Release preparation does not make live provider or potentially billable model calls.
