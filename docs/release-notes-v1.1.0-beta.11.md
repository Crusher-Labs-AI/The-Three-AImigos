# The Three AImigos 1.1.0-beta.11

`v1.1.0-beta.11` preserves the published beta 10 release and adds the configure error-reporting correction from PR #2.

## What changed

- A selected model that cannot be verified during `three-aimigos configure` now names the model and provider and directs the user back to `three-aimigos configure`.
- Declining a potentially billable verification probe during either `init` or `configure` now reports that decision explicitly rather than printing `Error: command failed`.
- A failed or declined `configure` attempt does not invoke an unavailable provider model and leaves the existing project configuration unchanged.

For example, selecting Grok 4.6 without an installed xAI CLI now reports that Grok 4.6 could not be verified, preserves the existing configuration, and recommends rerunning `three-aimigos configure` or selecting another model.

## Codex compatibility notes

The one allowed non-fatal Codex skill-budget diagnostic is an exact-string allowlist for the English prose observed from Codex CLI 0.147.0. This coupling is intentional and fail-closed: if Codex rewords or localizes that diagnostic, verification fails and names the selected model rather than treating an unknown error item as safe.

The `--output-last-message` receipt has not been removed. It remains a consistency check for a complete JSONL turn and rejects disagreement with the structured response. It cannot promote missing or incomplete JSONL: one exact response and a `turn.completed` event are still required, and unknown errors, model substitution, cancellation, or `turn.failed` continue to fail closed.

## Install or update

From an authorized GitHub CLI session in a normal setup directory, not `C:\WINDOWS\System32`:

```powershell
gh release download v1.1.0-beta.11 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.11.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.11.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.11`. Verify the tarball against `SHA256SUMS.txt` before installation.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.11/docs/quick-install.md).

## Verification scope

PR #2 was rebased onto the published beta 10 commit and passed the complete automated suite before release preparation. Beta 11 release verification covers the full automated suite, dashboard browser checks, package inspection, checksum validation, and isolated installation. It does not include a live provider call or `three-aimigos start`, so this release does not claim live workflow acceptance.
