# The Three AImigos 1.1.0-beta.14

`v1.1.0-beta.14` fixes Full Council runs that completed provider work but stopped with `malformed-response`. The orchestrator previously sent a bare request object while requiring a strict JSON response, so Claude, Codex, and Grok naturally returned prose that could not be accepted.

## Corrected

- Sends every role an explicit JSON-only response contract with the exact required fields, allowed values, and non-whitespace constraints.
- Passes the same schema to native structured-output command surfaces when available:
  - Claude: `--json-schema`
  - Codex: `--output-schema`
  - Grok: `--json-schema`
- Reads Claude and Grok's validated `structured_output` payload rather than their companion prose result.
- Accepts a valid Grok structured-only response when no prose accompanies it.
- Uses Codex's `--output-last-message` receipt to identify the final answer while allowing normal progress messages before it.
- Continues to fail closed on provider errors, reroutes, model substitution, malformed events, missing structured payloads, schema failures, and receipt mismatches.

Google Gemini and Google Antigravity keep the explicit JSON-only prompt contract and strict post-response validation because their supported CLI surfaces do not currently expose the same native schema flag.

## Retained compatibility boundaries

The accepted non-fatal skill-budget diagnostic remains an exact allowlist for the prose emitted by Codex CLI 0.147.0. Any other error-like event fails closed. The `--output-last-message` file is a consistency receipt for a complete turn. Missing or incomplete JSONL must fail closed; the receipt cannot replace it, and a receipt mismatch is rejected.

Existing Grok 4.6 role assignments remain valid after the update and do not require `three-aimigos configure` unless the user wants to change the lineup.

## Host behavior

The installed skill now treats normalized CLI responses as the only proof that a role succeeded. After a stopped workflow, the host reports the recorded state and recovery actions; it does not infer that selected reviews succeeded or failed, and it does not ask the user to continue with a partial council.

## Verification

- TypeScript typecheck passed.
- ESLint passed.
- Production build passed.
- All 667 automated tests passed across 33 test files.
- An independent adversarial re-review reported no remaining findings.
- No live billable provider calls were made during release preparation. The regression coverage uses retained response shapes, current installed CLI command surfaces, and provider envelope fixtures.

## Release status

- This is a private GitHub prerelease for authorized repository users.
- The assets are `the-three-aimigos-1.1.0-beta.14.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.

## Install or update

```powershell
gh release download v1.1.0-beta.14 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.14.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.14.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.14`. Verify the tarball against `SHA256SUMS.txt` before installation.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.14/docs/quick-install.md).
