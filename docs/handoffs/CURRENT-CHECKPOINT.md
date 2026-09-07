# The Three AImigos Development Checkpoint

Updated: 2026-09-06 (beta.17 built, committed, and synced; private release upload awaits explicit approval)

## Resume Here - beta.17 release

The user requested a new beta, commit, save, sync, and tracker update after the Gemini
transport check passed. Beta preparation and branch/tag sync are complete. Automatic approval
review separately rejected the private GitHub release upload because it requires explicit
publication approval beyond the earlier no-publish restriction. The upload process never
started; a subsequent GitHub read confirmed `release not found`. No workaround was attempted.
No merge to main, npm publication, or further provider call was performed.

- Repository: https://github.com/iambigd60/The-Three-AImigos (private).
- Branch: `codex/integrate-beta16-main`; release source `3364e73fd4432c03e9860cafcb61b113f0e9303d`.
  The branch and annotated beta.17 tag were pushed and their exact remote SHAs verified.
  This later checkpoint/README-status-only commit does not change the tagged release archive.
- Working checkout: `C:\Users\iambi\OneDrive\Documents\ThreeAImigos\.worktrees\integrate-beta16-main`.
- Canonical checkout and local installed-command link: `C:\Projects\The-Three-AImigos`.
- Release version/tag: `1.1.0-beta.17` / `v1.1.0-beta.17`.
- Status: beta.17 verified, packaged, committed, and synced. Private prerelease upload and
  fresh release-download checksum verification are BLOCKED BY EXPLICIT PUBLICATION APPROVAL.
- Next authorized action after approval: create the private prerelease from the existing tag
  and the two verified assets, then download and compare SHA-256. Do not rebuild, retag, or
  rerun model calls just to finish publication. Planned release URL (not live yet):
  https://github.com/iambigd60/The-Three-AImigos/releases/tag/v1.1.0-beta.17.
- Beta.17 install guides are staged for that publication; their release-download commands
  cannot work until approval and upload. Beta.16 remains the last downloadable prerelease.
- Package/model changes: beta metadata and install guides aligned; selected models preserved.
- Release assets: `the-three-aimigos-1.1.0-beta.17.tgz` and `SHA256SUMS.txt`; beta.16 assets stay unchanged.
- Remaining acceptance limits: representative real-project task and historical Full Council
  gate are not completed; transport checks are not software correctness approval. Windows
  timeout cleanup and slow status investigation remain open. Release notes disclose these limits.
- Merge to main, any public/npm release, and further provider work remain separate decisions.

### Beta.17 verification

- Typecheck, ESLint, and build passed after the final redaction fix.
- All 1,889 tests / 34 files passed with `npm run test:run -- --maxWorkers=1` in 43.38 seconds.
  Default-parallel verification first hit six five-second timeouts alongside browser tests,
  then one different five-second timeout without the browser suite. Single-worker execution
  changed only concurrency: no test, assertion, or deadline was removed or relaxed. Parallel
  Windows/OneDrive execution remains a test-harness reliability limitation, not a claimed
  fully root-caused defect. Do not report the final default `npm run verify` as passing.
- All 18 desktop/mobile Playwright dashboard tests passed in 50 seconds.
- Focused review found a duplicate-member JSON credential leak in the new redactor. Four
  direct/embedded regression cases failed before the fix and passed after it; the focused
  redaction/OpenAI suite passed 334 tests. The reviewer rechecked the fix and found no
  remaining Critical/Important issue. Unchanged receipt formatting and fail-closed behavior
  remain covered; no provider call was repeated.
- GitHub Actions has no configured workflows or branch runs available; local verification
  is the evidence, not a claimed remote CI pass.
- The unchanged `origin/main` baseline is `01c5b5db445971e5727da3b2fba659be7121dd43`.
- Final tarball: 1,201,205 bytes / 29 package entries. Required CLI, dashboard, skill,
  manifests, and beta.17 release notes are present; source/tests/private runtime folders
  are excluded. Isolated offline install reports `1.1.0-beta.17` and exposes the timeout option.
- Archive SHA-256: `8b2c14b5059c1124300fef6fe321caf9eea1eea727376ffee321aa49651f8691`.
- Local archive/checksum directory:
  `C:\Users\iambi\OneDrive\Documents\ThreeAImigos\.worktrees\integrate-beta16-main\.superpowers\sdd\2026-09-06-reliability\beta.17`.
- Canonical archive/checksum copy: `C:\Projects\The-Three-AImigos\.superpowers\releases\v1.1.0-beta.17`.
  Both copies match the SHA-256 above. The locally linked installed command was rebuilt
  from the synced canonical checkout and reports `1.1.0-beta.17`.
- Installed bundle SHA-256: `708e2fba3d2743955315dc0ada736b4b7db21abde0bb975da2fe7981d8a29f1f`.
  Standard / maxAuditRounds 0 and all three selected models were rechecked unchanged.
- Rollback: beta.16 assets/tag remain untouched. Download and verify its existing archive
  before reinstalling if needed. Canonical pre-sync repairs are preserved in stash commit
  `9cef4110ca891cbfb4c102abf14ab3e07b3b4f0e`, named
  `backup: pre-beta17 verified local repairs 2026-09-06`. They are already incorporated into
  beta.17; do not blindly reapply the stash over this release.

This section supersedes the working-copy, release-permission, and next-action statements in
the historical investigation below. The beta is for further validation, not a production signoff.

## Reliability investigation before beta.17

The user's intended product remains a skill coordinating Architect, Auditor, and Visionary,
with an explicitly selected provider/model for each role. No redesign or extra role is required.
Greybeard production-debugging and codebase-auditor methods were used to trace installed
code, retained failures, process execution, and response handling.

### Observed causes

| Cause | Evidence and consequence | Repair |
|---|---|---|
| The installed command was stale | Global npm package still contained the pre-fix authorization regex consuming the rest of a JSONL line. Its version was still beta.16, indistinguishable from repaired source by version alone. | Replace the local installed command with the verified canonical checkout. |
| Redaction still changed valid output into invalid output | New regression tests reproduce numeric/object credential fields corrupting JSON and escaped final-message credentials differing from the same receipt. | Redact valid JSON by its structure, including embedded JSON strings; preserve unchanged bytes and actual malformed-output rejection. |
| Failure causes never reached normal CLI output | Orchestrator recorded safe diagnostic codes but omitted them from WorkflowResult, so callers only saw failed/retry. | Preserve safe diagnostics through runStart and print role, model, code, and recovery advice, including with retention none. |
| Model processes had no time limit | runStart set deadlineMs to null; invocation translated it to timeoutMs 0. | Five-minute default per provider call; explicit --timeout-seconds override from 1 through 86400. |
| Gemini probes and actual work used different trust requirements | September 6 smoke created no Gemini chat. A non-billable startup reproduction in the same fixture exited 55 with the exact untrusted-directory error. The probe includes --skip-trust; invoke deliberately does not. Neither the affected project nor the fixture was in the trust list. | Added gemini-exit-untrusted-workspace and a concrete trust recovery message. With explicit user approval, trusted only the affected project and exact fixture; the subsequent Auditor-only transport check passed. |
| Gemini quota was amplified by workflow and provider retries | Latest recorded council failure took about nine minutes; tracker evidence identifies a free-tier key and ten Gemini attempts per main-model request. Full Council also invokes Gemini for analysis and final review, plus up to two correction reviews. | User chose to keep Gemini free. Use Standard and maxAuditRounds 0 in the affected project; Gemini workspace maxAttempts 1 and retryFetchErrors false. |

The old inference that Codex's warning preamble caused every failure was disproved by
captured clean JSONL. The actual production failure was in our capture/redaction layer.
Gemini's recorded quota/outage failure is a separate availability problem.

### Current configuration and cost

The affected project is C:\Projects\postcrisp-phase-0-containment. The three model assignments
are unchanged. Standard material work uses one Auditor invocation; Visionary is requested
only when its declared capabilities are needed. maxAuditRounds 0 stops for a user decision
after CHANGES_REQUIRED instead of automatically spending another Gemini review.
For a task needing all three roles, use --material --capability alternatives (or the actual
research/multimodal need). This is one Gemini CLI invocation, not a promise of one API
request: tool use and provider internals can require additional requests.

Gemini's documented project settings control retries:
[official configuration reference](https://geminicli.com/docs/reference/configuration/).
No billing plan, authentication mode, subscription, or model change was made. Incremental
monthly subscription cost: $0. Existing provider quotas still apply.
The prior configuration is retained at
C:\Projects\postcrisp-phase-0-containment\.three-aimigos\config.before-2026-09-06-reliability.json.

### Execution path

~~~mermaid
flowchart LR
  Skill[Host skill] --> Config[Three role assignments]
  Config --> Workflow[Standard workflow and per-call timeout]
  Workflow --> CLIs[Provider CLIs]
  CLIs --> Redact[Structured output redaction]
  Redact --> Validate[Model and response validation]
  Validate --> Result[Result or visible failure cause]
~~~

### Verification and remaining work

- Nine new redaction/receipt regression failures were witnessed before the fix; the focused
  adapter/redaction/process suite then passed 336 tests.
- Failure reporting/recovery and timeout regressions were witnessed failing before fixes.
- Final npm run verify passed in the canonical checkout after the trust diagnostic:
  typecheck, lint, development build, 34 files / 1,885 tests.
- Independent bounded review found no blocking regression.
- Local installation now links to C:\Projects\The-Three-AImigos; installed and canonical
  bundle hashes matched. The old global package is backed up in the OneDrive worktree under
  .superpowers/sdd/2026-09-06-reliability/node_modules/installed-package-backup.
- All 18 dashboard browser tests and npm pack --dry-run --ignore-scripts passed. No tarball
  was created.
- Isolated installed-command smoke 10b7ef93-87f6-4e2e-8cc2-041940c59ec0 completed in about
  18 seconds. Both OpenAI roles returned valid responses; Gemini exited before model work.
  The subsequent empty-input startup reproduction confirmed exit 55 / untrusted workspace.
  This was a transport check, not independent approval of application correctness.
- After automatic approval review required explicit consent, the user approved the two
  exact persistent Gemini trust entries. Added TRUST_FOLDER only for
  C:\Projects\postcrisp-phase-0-containment and
  C:\Users\iambi\OneDrive\Documents\ThreeAImigos\.worktrees\integrate-beta16-main\.superpowers\sdd\2026-09-06-reliability\smoke.
  Existing entries were preserved; no parent trust or global bypass was added. Backup:
  C:\Users\iambi\.gemini\trustedFolders.before-2026-09-06-reliability.json.
- The approved Auditor-only installed-command transport check passed in 12.348 seconds:
  run 83dd6876-6935-4a10-8e57-8115eb629fb9, 2026-09-07T00:17:28.956Z through
  00:17:41.304Z (September 6 local time), google-gemini / gemini-3.5-flash, one invocation,
  focused profile, 60-second timeout, one-attempt Gemini settings. It returned the requested
  valid JSON response and completed normally. The summary reports 676 tokens as a partial
  estimate; this is not authoritative provider billing or quota accounting.
- All three selected models have now passed the installed response-transport path across
  these two checks. No OpenAI call was repeated. The fixture contained no application source;
  its requested APPROVED verdict is not a correctness audit or release approval.
- The installed bundle still matches the canonical checkout, the selected models are
  unchanged, and the affected project retains Standard / maxAuditRounds 0. No full test
  suite was repeated for this trust-and-tracker-only follow-up; the prior results above stand.
- Remaining decisions: select and authorize a representative real-project Standard task
  if end-to-end application acceptance is desired; decide when to commit these saved repairs;
  separately approve any merge, new beta/version, tag, publication, or push. The historical
  Full Council release gate below has not been run or silently treated as satisfied. No more
  provider calls are queued by this handoff.
- Current source repairs are saved in both checkouts but remain uncommitted. The canonical
  branch tip remains 78b7405; no Git history or remote has been changed by this repair.
- No new beta, package-version change, merge to main, tag, publication, or push.

Inference: the main reliability gap was testing fabricated envelopes in source while
continuing to run an older installed package, with little live coverage of Gemini's capacity.
The appropriate acceptance gate is now the installed command plus real provider output,
not the size of the unit-test suite. Global Gemini hooks/MCP remain a separately recorded
context-overhead risk; they have not been silently removed from the user's environment.

The non-billable status check was slow and temporarily marked Gemini unavailable, but
a direct version check and the same stripped-environment version check both completed in
about 1.3 seconds. Its delay is not root-caused. Execa's Windows timeout requests termination
and then waits for exit/stdio, so five minutes is a termination trigger, not a guaranteed
wall-clock ceiling if Windows process cleanup hangs. This limitation is tracked explicitly.

The sections below retain the August evidence. This section supersedes their next-action
and working-copy status where they differ.

## Historical August Resume Here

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

## August next action (superseded by September 6 user direction above)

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
