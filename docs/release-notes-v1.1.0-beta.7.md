# The Three AImigos 1.1.0-beta.7

`v1.1.0-beta.7` corrects the remaining Codex access-verification failure seen on Windows after beta 6.

## What changed

- For an isolated access probe only, one exact `OK` response followed by a clean Codex `turn.completed` event proves model access even if the Codex process later times out or exits nonzero during cleanup.
- Canceled probes, malformed JSONL, provider errors, incomplete turns, model mismatches, and responses other than exact `OK` still fail closed.
- Normal Three AImigos workflows still treat timeouts and nonzero provider exits as failures.
- Codex access probes now use `--ignore-user-config` and `--ignore-rules`, preventing user-level MCP servers, hooks, rules, and reasoning settings from affecting the check. Authentication still uses the normal Codex account.
- The Codex access-probe window is now 120 seconds.

The user-approved probe still makes one potentially billable model request. It remains read-only, uses the exact selected model, runs outside the target repository, and has no fallback model.

## Install or update on Windows

```powershell
cd $HOME\Downloads
gh release download v1.1.0-beta.7 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.7.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.7.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.7`. Then initialize from the target project:

```powershell
cd C:\path\to\your-project
three-aimigos init
```

A successful initialization writes `.three-aimigos\config.json`; a failed or declined probe writes no configuration.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.7/docs/quick-install.md).

## Verification performed for this release

- Focused Codex adapter regression tests, including post-turn nonzero exit, timeout, cancellation, malformed output, model mismatch, and exact-response cases.
- Type checking, linting, build, and complete automated test suite.
- Browser dashboard tests.
- Clean npm package creation and isolated installation smoke checks.
- Release-asset checksum verification.

Release preparation does not make live provider or potentially billable model calls.
