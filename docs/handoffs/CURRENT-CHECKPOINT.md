# The Three AImigos Development Checkpoint

Updated: 2026-08-24

## Resume Here

- Repository: `https://github.com/iambigd60/The-Three-AImigos`
- Branch: `codex/integrate-beta16-main` (local only; do not push, merge, publish, tag, or create a new beta)
- Base package version: `1.1.0-beta.16`; no package-version or lockfile change is pending
- Latest commits:
  - `6ec272d fix: accept provider terminal warning preambles`
  - `d0e5828 refactor: remove Antigravity provider`
- Selected target-project roles remain unchanged: Architect `openai/gpt-5.5`, Auditor `google-gemini/gemini-3.5-flash`, Visionary `openai/gpt-5.6-sol`.

The current branch is intentionally not release-ready. Do not create another beta until the two live provider failures below are corrected and a single bounded Full Council smoke passes.

## Verified State

- `npm run verify` passed on this branch: typecheck, lint, build, and 1,802 tests.
- `npm pack --dry-run` passed after the Antigravity removal.
- Google Antigravity is fully removed from the selectable configuration, provider registry, Doctor report, dashboard, documentation, and packaged source. A regression test retains the old identifier only to prove it is rejected.
- No push, merge, tag, publication, package-version change, or model-selection change has occurred.

## Live Failure Evidence

One bounded Full Council, read-only health-check run against `C:\Projects\postcrisp-phase-0-containment` is the current diagnostic evidence. Do not repeat it until an implementation change addresses a named failure.

1. **OpenAI / Architect — `openai-stream-invalid-json`**
   - The underlying Codex session produced a valid schema-shaped final Architect response, but `src/providers/openai.ts` rejected stdout before accepting it.
   - The adapter already requests Codex's owned `--output-last-message` receipt when an output schema is present. It currently calls `codexOutput(result.stdout, ...)` before it can use that receipt.
   - Investigate a narrowly safe receipt-precedence path for an otherwise completed Codex turn with a valid owned receipt and a benign non-JSON stdout preamble. Do not broadly ignore arbitrary stdout or weaken failed/timeout/cancel handling.

2. **Gemini / Auditor — `provider-invocation-failed`**
   - The configured Gemini command starts, but the retained local Gemini session has no model event before the process exits nonzero.
   - An experiment adding `--skip-trust` did not resolve it and was removed; do not reintroduce it without a reproducing test and captured error evidence.
   - The dashboard deliberately redacts process output, leaving no actionable exit detail. Add a narrowly redacted diagnostic category or retained safe failure metadata before changing invocation flags or provider selection.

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
