# The Three AImigos 1.1.0-beta.15

`v1.1.0-beta.15` fixes the provider-specific failures that could leave a configured Full Council blocked even though all three CLIs were installed and authenticated.

## Corrected

- Codex now recognizes three non-fatal `item.completed` diagnostic families: feature deprecation, hook-timeout clamping, and skill-context budget notices. Unknown or malformed error items, top-level errors, failed turns, substitution or rerouting signals, malformed streams, duplicate or conflicting responses, model mismatches, and final-message receipt mismatches still fail closed.
- Grok no longer uses native `--json-schema` for tool-using role work. Live probes showed that surface could produce schema-valid one-letter placeholders. The adapter now reads the normal terminal JSON response, and the coordinator applies the same strict workflow schema and Zod validation before accepting it.
- Claude runs with empty setting sources, strict MCP configuration, and an explicit role-appropriate tool allowlist. Read-only roles remain in plan mode.
- Codex workflow calls now use the same `--ignore-user-config`, `--ignore-rules`, and `--skip-git-repo-check` isolation as access probes.
- Grok runs with `--verbatim`, `--no-memory`, and denied MCP meta-tools while retaining its native read-only sandbox and role-specific built-in tool allowlists.

## Why this matters

The failed beta.14 run exposed three independent host-inheritance problems:

- Codex completed successfully but emitted benign CLI diagnostics in records labeled as error items, so the adapter rejected a valid result.
- Grok completed native structured output with placeholder field values that passed the provider schema but carried no useful analysis.
- Claude loaded user skills, plugins, hooks, and MCP configuration and did not reach a terminal role response before the coordinator deadline.

The provider processes are now bounded by the coordinator's role contract instead of the user's interactive CLI customization.

## Verification

- TypeScript typecheck passed.
- ESLint passed.
- Production build passed.
- All 669 automated tests passed across 33 test files.
- A disposable live Full Council run using Claude Fable 5, GPT-5.6 Sol, and Grok 4.6 completed in 57 seconds.
- The live run completed all 5 dispatched calls, recorded 0 provider failures, captured exact usage for all 5 calls, and ended with an `APPROVED` Auditor verdict.
- All three initial role responses contained meaningful evidence from the fixture repository; no provider returned placeholder output.

## Retained boundaries

- There is no silent provider or model fallback.
- The Auditor remains read-only and is still the only role that can approve work.
- The Visionary remains non-mutating.
- Architect write access is limited to execution and correction phases.
- Gemini CLI may still apply user-level configuration because its current adapter does not expose equivalent isolation controls.

## Release status

- This is a private GitHub prerelease for authorized repository users.
- The assets are `the-three-aimigos-1.1.0-beta.15.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.

## Install or update

```powershell
gh release download v1.1.0-beta.15 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.15.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.15.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.15`. Verify the tarball against `SHA256SUMS.txt` before installation.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.15/docs/quick-install.md).
