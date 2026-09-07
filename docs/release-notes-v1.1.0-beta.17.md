# The Three AImigos 1.1.0-beta.17

`v1.1.0-beta.17` packages the integration branch's reliability repairs as a new private beta. It retains the three configurable roles and explicit model choices; it does not merge the branch into `main`.

## Corrected

- Structured-output redaction masks sensitive fields without destroying valid JSON, JSONL boundaries, or embedded JSON strings. OpenAI final output and receipts are compared after the same redaction. Malformed responses and model substitution still fail closed.
- Normal CLI results now identify the failing role, provider, model, safe diagnostic code, and recovery advice, even when retention is `none`.
- Provider calls default to a five-minute timeout. `--timeout-seconds <seconds>` accepts 1 through 86400 and applies per call, not to the total workflow.
- Gemini failures distinguish quota exhaustion, authentication, untrusted workspaces, unavailable models, usage errors, and transient server/transport failures. Quota exhaustion and trust failures do not invite blind retry loops.
- Captured provider-output regressions harden OpenAI, Anthropic, Gemini, xAI, and prerequisite handling. xAI assistant usage no longer incorrectly requires a result-frame-only field.
- Google Antigravity is removed. Gemini CLI remains the supported Google adapter; existing Antigravity configurations are explicitly rejected.
- Package identity, plugin manifests, install instructions, and release checks now consistently identify beta.17. The beta.16 archive is not overwritten or relabeled.

## Model choices and Google free-tier usage

Upgrading does not change existing role assignments. The validated local lineup remains Architect `openai/gpt-5.5`, Auditor `google-gemini/gemini-3.5-flash`, and Visionary `openai/gpt-5.6-sol`.

For the user's affected project, the approved local configuration uses Standard with `maxAuditRounds: 0`, plus Gemini project settings `general.maxAttempts: 1` and `general.retryFetchErrors: false`. These are project-local choices, not silently imposed package defaults. Standard material work makes one Auditor invocation; tool use may still require multiple provider requests. Existing Google authentication and quota limits remain in effect.

Trust was explicitly approved only for the affected project and isolated transport fixture. Installation does not add trust entries, disable trust checks, or change billing settings.

## Verification

- TypeScript typecheck, ESLint, and build passed.
- All 1,889 tests passed across 34 files with `npm run test:run -- --maxWorkers=1`, including tracked-source package creation and isolated installation. No tests were skipped or deadlines increased. Default-parallel runs encountered intermittent five-second test timeouts on this Windows/OneDrive checkout; single-worker execution passed in 43.38 seconds.
- All 18 desktop/mobile dashboard browser tests passed.
- Independent focused review found a duplicate-JSON-key redaction leak; four red-before-green regressions cover the fix. The reviewer confirmed no remaining Critical or Important issue in the scoped repair.
- Final archive installation and release-download checksum evidence are recorded in the repository checkpoint.

Across two bounded transport runs on September 6, all three selected role/model combinations produced valid transport responses: both OpenAI roles in run `10b7ef93-87f6-4e2e-8cc2-041940c59ec0` and the remaining Gemini Auditor in run `83dd6876-6935-4a10-8e57-8115eb629fb9` (12.348 seconds). The first run's Gemini trust failure was resolved before the Auditor-only check. These checks used a disposable fixture without application source. The requested `APPROVED` transport response is not a software correctness audit.

## Known limits

- A representative real-project end-to-end task and the historical Full Council gate have not been newly completed. This beta is available for further validation, not a production-readiness claim.
- Windows process termination can outlast the timeout trigger while exit/stdio cleanup finishes. The previously slow non-billable status check is not fully root-caused.
- Provider quota/outages and global Gemini hooks/MCP context can still affect execution. No automatic model fallback or global configuration cleanup is introduced.
- `--whole-repository` is currently required for executable provider workflows; path-only starts still fail closed before provider calls.

## Release status

- Private GitHub prerelease for authorized repository users.
- Assets: `the-three-aimigos-1.1.0-beta.17.tgz` and `SHA256SUMS.txt`.
- The npm package is not published. `main` is unchanged.

## Install or update

```powershell
gh release download v1.1.0-beta.17 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.17.tgz" --pattern "SHA256SUMS.txt"
# Verify the tarball against SHA256SUMS.txt before installing.
npm install -g .\the-three-aimigos-1.1.0-beta.17.tgz
three-aimigos --version
```

The version must report `1.1.0-beta.17`. For the complete checksum and host-integration steps, see [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.17/docs/quick-install.md).
