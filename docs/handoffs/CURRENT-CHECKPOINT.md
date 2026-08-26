# The Three AImigos Development Checkpoint

Updated: 2026-08-26 (release-gate smoke run: Architect and Visionary completed live — the redaction fix is validated; the Auditor is blocked by the Gemini free-tier quota, see below)

## Resume Here

- Repository: `https://github.com/iambigd60/The-Three-AImigos`
- Branch: `codex/integrate-beta16-main` (pushed to GitHub; work continues here — do not merge, publish, tag, bump the version, or create a new beta until the release gate passes)
- Canonical local checkout: `C:\Projects\The-Three-AImigos` on this branch. The OneDrive worktree `...\ThreeAImigos\.worktrees\integrate-beta16-main` holds the same history; `...\.worktrees\three-aimigos-v1` and branch `fix/xai-grok-cli` are fully merged/superseded.
- Base package version: `1.1.0-beta.16`; no package-version or lockfile change is pending
- Latest commits:
  - `dfdcbcf fix(xai): accept captured assistant usage without server_tool_use`
  - `04ffe5b fix: harden probe outcome interpretation` (cherry-picked from fix/xai-grok-cli)
  - `f12ee26 fix: name the local cause of verification failures` (cherry-picked)
  - `387781b test: cover configure probe failures end to end` (cherry-picked)
  - `8e54978 docs: record stdout-corruption root cause and resolution`
  - `0b1339b fix: compare receipts after identical redaction`
  - `f262ad2 fix: keep redaction from corrupting provider streams`

The cherry-picked captured-output tests exposed that the xAI usage validator demanded `server_tool_use` on the assistant frame, which real Grok Build 1.0.5 output omits (synthetic-fixture assumption — the recurring disease). Fixed in `dfdcbcf`; the field stays required on the result frame and prototype-reachable values still fail closed.
- Selected target-project roles remain unchanged: Architect `openai/gpt-5.5`, Auditor `google-gemini/gemini-3.5-flash`, Visionary `openai/gpt-5.6-sol`.

The branch is not release-ready until one bounded Full Council smoke passes cleanly. Both live failures are root-caused and fixed at the unit level; the full evidence chain is in `docs/handoffs/grok-openai-stdout-evidence.md`.

## Verified State

- `npm run verify` passed on this branch after the cherry-picks, the xAI usage fix, and the Gemini exit-classification fix: typecheck, lint, build, and 1,863 tests.
- Environment observations from the smoke investigation (documented, deliberately not changed):
  the user's global lean-ctx layer is wired into the Gemini CLI (`~/.gemini/settings.json`
  BeforeTool hooks + trusted MCP server) and injects a multi-KB instruction blob (including
  "BUDGET: <=150 tok. ZERO NARRATION") into every council session's context — a live risk to
  the Auditor's structured-response contract once calls start completing. Separately, the
  Gemini CLI hard-fails headless in untrusted folders elsewhere; in postcrisp it proceeds
  with an approval-mode override (postcrisp is not in `~/.gemini/trustedFolders.json`).
  Prior decision that `--skip-trust` stays out of `invoke` is unchanged.
- Google Antigravity remains fully removed; a regression test retains the old identifier only to prove it is rejected.
- The branch itself is pushed to GitHub (2026-08-26, user-directed). No merge, tag, publication, package-version change, or model-selection change has occurred.
- A second bounded Full Council smoke ran after `db2b601`/`e2f59c1` (run `c12d0290`): the Visionary completed, the Auditor recorded the new `gemini-exit-quota` classification (verified live), and the Architect still failed `openai-stream-invalid-json` — which led to the redaction root cause below. The per-fix smoke allowance is consumed; the next smoke is the release-gate validation run.

## Live Failure Resolution

1. **OpenAI / Architect — `openai-stream-invalid-json`: root cause found and fixed (`f262ad2`), pending live validation.**
   - The contaminant was never Codex: byte-exact capture confirmed Codex 0.148.0 keeps `--json` stdout as pure JSONL (tracing goes to stderr and is filtered off by default).
   - `redactSensitiveText` runs on stdout before the adapter parses it, and several patterns consumed to end-of-line or across unescaped quotes. Command output merely mentioning `Authorization: Bearer ...` or ending in a `*_TOKEN=...` assignment destroyed the JSONL line's structure. Content-dependent, hence intermittent; reproduced with the real function.
   - Redaction spans now stop at `"` and `\`: secrets still mask, structure always survives, all providers benefit. The receipt is redacted identically before byte-comparison (`0b1339b`), closing a latent false `openai-receipt-mismatch`.
   - Receipt precedence over leading preambles (`b4f3dd0`) and the `openai-receipt-missing` code (`e2f59c1`) remain as defense-in-depth and triage precision.

2. **Gemini / Auditor — resolved and verified live (`db2b601`).**
   - Root cause was external: `TerminalQuotaError` ("You have exhausted your daily quota on this model"), proven by the CLI's own crash reports mapped 1:1 to the failing runs. The invocation is sound; no invocation change was justified, and `--skip-trust` stays out.
   - Nonzero Gemini exits are now classified into fixed allowlisted codes (`gemini-exit-quota`, `-auth`, `-model-unavailable`, `-usage`); raw output never leaves the adapter. The smoke's summary recorded `gemini-exit-quota`, confirming the classification live.

## Release-Gate Smoke Result (2026-08-26, run `17a197aa`)

The authorized smoke ran read-only with `--whole-repository` (a `--path`-scoped request is
refused fail-closed: configured provider command surfaces cannot enforce a narrower manifest).

- **Architect (openai/gpt-5.5): COMPLETED live** with a full evidence-cited analysis. The
  redaction fix (`f262ad2`) is validated end to end — no `openai-stream-invalid-json`.
- **Visionary (openai/gpt-5.6-sol): COMPLETED live**, full analysis.
- **Auditor (google-gemini/gemini-3.5-flash): failed** (`provider-invocation-failed`). Root
  cause chain, from captured CLI output (Gemini CLI 0.55.1, same argv as the adapter):
  1. Google answered with live 502/503 (`Bad Gateway`, `UNAVAILABLE` / "high demand") plus
     undici `fetch failed` transport errors; the CLI retried with backoff for ~9 minutes and
     exited nonzero. Those texts matched no allowlisted class — fixed in `8a9c999`
     (`gemini-exit-unavailable`, `gemini-exit-network`).
  2. The terminal state of a full retry cycle is HTTP 429: **the API key is on the Gemini
     free tier — `generate_content_free_tier_requests`, limit 20/day for gemini-3.5-flash.**
     One council invocation's internal retries can consume the whole daily budget. This is
     why the Auditor has NEVER completed a live council call in any recorded run (Aug 20,
     Aug 24 ×3, Aug 26) while tiny init probes verify fine within the limit.

## Next Action (the release gate, blocked on a user decision)

The Auditor cannot reliably complete on a 20-request/day free-tier key. Options (model and
configuration changes are the user's call; the no-silent-fallback rule stands): enable paid
billing for the Gemini API key, switch the Gemini CLI to an OAuth plan with real capacity,
or reconfigure the Auditor role. After capacity exists, run the release-gate smoke again —
the Architect and Visionary legs are already proven, and an Auditor failure will now
self-explain (`gemini-exit-quota` / `-unavailable` / `-network`). Only after a clean smoke
may release preparation resume.

## Claude Handoff Requirements

- Work only on the two named adapter failures. Preserve the three selected models and the no-silent-fallback rule.
- Write a failing regression test first for each production change; run it red before implementation.
- Treat `--output-last-message` as a security boundary: accept it only with an appropriate completed-process proof and retain rejection for ordinary nonzero exit, timeout, cancellation, missing receipt, and disagreement cases.
- For Gemini, capture only non-secret failure classification (for example exit state/category); never persist raw prompts, responses, credentials, stdout, or stderr.
- Run `npm run verify` after changes. At most one controlled live Full Council smoke may follow a tested fix; do not retry in a loop.

## Resume Commands

```powershell
git switch codex/integrate-beta16-main
git status --short --branch
git log -3 --oneline
npm run verify
```

## Local-Only Evidence

- Current target-run record: `C:\Projects\postcrisp-phase-0-containment\.three-aimigos\runs\bdf21f3e-0097-4bf7-9d17-1abc0b1ba402.summary.json`
- Provider-native session evidence is local under `C:\Users\iambi\.codex\sessions\2026\08\24\` and `C:\Users\iambi\.gemini\tmp\postcrisp-phase-0-containment\chats\`.
- Detailed per-round implementation and review notes remain under ignored `.superpowers/sdd/` directories; they are supporting evidence, not the resume source of truth.
