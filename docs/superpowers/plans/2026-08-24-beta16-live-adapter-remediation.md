# Beta.16 Live Adapter Remediation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` and strict RED-GREEN-REFACTOR execution.

**Goal:** Correct the live xAI model-identity incompatibility and make every provider/orchestrator rejection persist a safe, exact diagnostic code so the OpenAI failure can be reproduced and fixed without another opaque beta.

**Architecture:** Provider adapters return only allowlisted diagnostic codes, never raw provider output. The orchestrator propagates those codes to dashboard activity and summary-retention records. xAI treats the CLI's selected `grok-X.Y` alias and its observed `grok-X.Y-build` execution identity as one explicitly verified model while continuing to reject every other substitution. OpenAI retains fail-closed behavior but names the precise failed check.

**Tech Stack:** TypeScript, Zod, Vitest, tsup, the existing provider registry, dashboard snapshot store, and run recorder.

## Global Constraints

- Do not change `package.json` version, create a package/tarball, tag, push, publish, or create a beta artifact.
- Do not change the configured model choices: Architect `openai/gpt-5.5`, Auditor `google-gemini/gemini-3.5-flash`, Visionary `openai/gpt-5.6-sol`.
- Preserve fail-closed provider/model behavior and prohibit silent fallback.
- An xAI alias is equivalent only when the reported identifier is exactly the selected identifier or exactly `${selectedIdentifier}-build`; `grok-4.3` must never satisfy selected `grok-4.6`.
- Successful xAI alias normalization returns the selected configured identifier as `observedModelId`, after validating every identity-bearing stream frame.
- Persist only allowlisted diagnostic codes and existing non-sensitive role/provider/model/phase/state fields. Never retain prompts, responses, tool output, stderr, credentials, session identifiers, absolute paths, or arbitrary adapter diagnostic text.
- Existing summary files remain readable: new summary diagnostic fields must be optional.
- Dashboard and summary diagnostic ordering must be deterministic despite parallel Full Council execution.
- Every production behavior change follows RED-GREEN-REFACTOR and includes the witnessed failing test in its implementer report.
- Run `npm run verify` after all task reviews. It is a non-billable compile/lint/test gate and must not be followed by packaging.
- A single live Full Council smoke against the existing target configuration is allowed only after the non-billable suite and whole-branch review pass. Do not edit the target configuration.

## Task 1: Safe Diagnostic Contract and Persistence

**Files:**
- Create: `src/providers/diagnostics.ts`
- Modify: `src/providers/types.ts`
- Modify: `src/orchestration/orchestrator.ts`
- Modify: `src/runtime/run-recorder.ts`
- Modify: `src/dashboard/contracts.ts`
- Modify: `src/dashboard/snapshot-store.ts`
- Modify focused unit/integration tests for these surfaces

**Required diagnostic codes:**
- `provider-result-invalid`
- `provider-identity-mismatch`
- `provider-invocation-failed`
- `provider-output-invalid`
- `role-response-invalid`
- `openai-stream-invalid-json`
- `openai-stream-invalid-event`
- `openai-stream-invalid-order`
- `openai-stream-unsafe`
- `openai-stream-terminal-missing`
- `openai-stream-message-missing`
- `openai-stream-message-blank`
- `openai-receipt-mismatch`
- `xai-stream-invalid-json`
- `xai-stream-invalid-order`
- `xai-stream-model-mismatch`
- `xai-stream-terminal-invalid`
- `xai-stream-output-mismatch`
- `xai-stream-usage-invalid`

**Behavior:**
- Export one Zod enum/schema and inferred type for the allowlist.
- Replace arbitrary `diagnostics?: string` acceptance with the allowlisted type.
- A malformed or arbitrary adapter result records `provider-result-invalid`; arbitrary text must never reach dashboard or summary files.
- Provider call and role failure dashboard events carry optional `diagnostic`; dashboard activity retains `state` and `diagnostic` as structured fields.
- Summary retention may include an optional bounded `diagnostics` array containing strict records with role, provider, model, phase, state, and code.
- Record locally detected orchestrator failures with the required generic codes and adapter-specific failures with their allowlisted adapter code.
- Sort retained diagnostics deterministically by role order (`architect`, `auditor`, `visionary`), then phase, state, and code.

**Tests:**
- First demonstrate that a failed provider diagnostic is currently lost from both dashboard activity and a retained summary.
- Demonstrate arbitrary diagnostic text is rejected and replaced with `provider-result-invalid` without leaking the text.
- Demonstrate deterministic diagnostic ordering for concurrently completed Full Council failures.
- Demonstrate legacy summaries without diagnostics still parse.

## Task 2: xAI Selected-Alias Compatibility

**Files:**
- Modify: `src/providers/xai.ts`
- Modify: `tests/unit/xai-adapter.test.ts`

**Behavior:**
- Accept identity-bearing stream frames that report either selected `grok-4.6` or exact execution identity `grok-4.6-build`.
- Permit a real mixed stream: initialization reports `grok-4.6`, terminal assistant reports `grok-4.6-build`, and result `modelUsage` reports `grok-4.6-build`.
- Continue to reject `grok-4.3`, `grok-4.6-build-extra`, missing identities, and inconsistent identities.
- Return `observedModelId: "grok-4.6"` only after the complete stream succeeds.
- Return the narrowest xAI diagnostic code for every malformed parser branch.

**Tests:**
- First add a live-shaped mixed-identity stream fixture and witness current beta.16 return `malformed-response`.
- Cover exact selected identity, exact `-build` identity, mixed alias/build identity, and substitution rejection.
- Cover representative diagnostic codes without weakening the terminal, usage, or output-equality checks.

## Task 3: OpenAI Adapter Diagnostic Precision

**Files:**
- Modify: `src/providers/openai.ts`
- Modify: `tests/unit/openai-adapter.test.ts`

**Behavior:**
- Preserve all existing accept/reject decisions.
- Attach the narrowest allowlisted OpenAI diagnostic code to malformed/unsafe stream results and receipt mismatches.
- Never attach raw event messages, output, receipt content, stderr, paths, or provider metadata.
- Keep successful responses free of diagnostics.

**Tests:**
- First demonstrate representative malformed and receipt-mismatch results currently omit a diagnostic.
- Cover invalid JSON, invalid event shape, invalid ordering, unsafe event/item, missing terminal, missing message, blank message, and receipt mismatch.
- Confirm no sensitive fixture text appears in serialized failures.

## Task 4: Non-Billable Verification, Whole-Branch Review, and Controlled Smoke

**Actions:**
- Run the complete `npm run verify` gate and record exact counts/output.
- Generate a whole-branch review package and obtain independent code review.
- If review finds load-bearing defects, fix them through the bounded review loop and rerun the covering tests plus `npm run verify`.
- Build normal `dist` output only as part of `npm run verify`; do not pack or create a release artifact.
- From `C:\Projects\postcrisp-phase-0-containment`, invoke the reviewed local `dist/cli.js` for exactly one Full Council smoke using the existing configuration and objective focused on adapter health. Do not modify configuration or production data.
- Inspect the resulting summary/dashboard diagnostics. If OpenAI still fails, stop release work and create a new TDD task from the exact code; do not build a beta.
- Report the live result and remaining merge/release decisions. Do not push, publish, tag, merge into `main`, or version a beta.

## Whole-Branch Review Remediation Addendum

The first whole-branch review at `f0a95cd` found three Important fail-closed gaps. The controlled live smoke remains blocked until all three are fixed through the same TDD and independent-review gates and a fresh whole-branch review passes.

### Task 5: OpenAI Process-Failure Diagnostic Precedence

**Files:**
- Modify: `src/providers/openai.ts`
- Modify: `tests/unit/openai-adapter.test.ts`
- Modify: `tests/integration/orchestrator.test.ts`

**Behavior:**
- Preserve every existing OpenAI state and accept/reject decision.
- A non-authoritative non-completed process result must not inherit a parser diagnostic from empty or partial stdout.
- Ordinary nonzero exit, timeout, and cancellation must allow the orchestrator to persist `provider-invocation-failed`.
- Completed processes rejected by stream or receipt validation retain their narrow OpenAI diagnostic.

**Tests:**
- First witness a nonzero/empty-output result carrying `openai-stream-terminal-missing` instead of the generic invocation code.
- Add exact adapter assertions for ordinary nonzero, timeout, and cancellation results.
- Add orchestration persistence coverage proving `provider-invocation-failed` reaches dashboard activity and retained summary diagnostics.

### Task 6: Anthropic Identity-Evidence Agreement

**Files:**
- Modify: `src/providers/anthropic.ts`
- Modify: `tests/unit/anthropic-adapter.test.ts`

**Behavior:**
- Treat top-level `model` and `modelUsage` as independent identity evidence rather than a fallback chain.
- When top-level `model` exists, it must equal the requested model.
- When `modelUsage` exists, it must include a valid requested-model entry while continuing to allow documented auxiliary entries.
- Reject contradictory or missing required identity evidence before returning a completed invocation; preserve existing successful selected-plus-auxiliary behavior.

**Tests:**
- First witness matching top-level model plus substitute-only usage being accepted.
- Cover matching top-level plus substitute-only usage rejection, substituted top-level plus selected usage rejection, and valid selected-plus-auxiliary success.

### Task 7: Gemini Access-Probe Lifecycle Strictness

**Files:**
- Modify: `src/providers/google-gemini.ts`
- Modify: `tests/unit/google-adapters.test.ts`

**Behavior:**
- Require a plain-object initialization exactly once and before any terminal result.
- Permit only documented intermediate record types in valid lifecycle positions.
- Require exactly one successful terminal result after initialization and reject every record after it.
- Reject arrays, typeless or unknown records, duplicate or late initialization, and contradictory identity-bearing records.

**Tests:**
- First witness a result-before-init/post-result substituted-message stream being accepted.
- Cover result before init, duplicate or late init, every post-result record, arrays, typeless or unknown records, substituted intermediate identity, and the valid documented stream.

### Task 8: Reverification, Re-Review, and Controlled Smoke

- Run the three focused provider suites and orchestration persistence tests.
- Run a fresh standalone `npm run verify`.
- Regenerate the whole-branch review package from `origin/main` and obtain a new independent review.
- Only if that review passes may the one approved live Full Council smoke run under the unchanged target configuration.
- All original no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.

## Whole-Branch Review Round 2 Remediation Addendum

The second whole-branch review at `1fdebc3` confirmed the first three Important findings were addressed, then found two additional Important gaps and one Minor release-provenance defect. The controlled live smoke remains blocked.

### Task 9: Missing-Gemini Installation Recovery

**Files:**
- Modify: `src/application/prerequisites.ts`
- Modify: `tests/unit/prerequisites.test.ts`

**Behavior:**
- For `installed:false`, an exact single `install-provider` recovery becomes `install-required`, including the real Gemini shape with `health:"unavailable"`.
- An exact single `retry` recovery may remain `unknown`.
- Empty, contradictory, unsupported, or multi-action recovery shapes remain `unknown`.
- A required missing Gemini provider and a bootstrap two-of-four scenario produce actionable install guidance, action-required state, and the correct exit code.

**Tests:**
- First witness the real Gemini missing-CLI shape being classified `unknown` with no install action.
- Use production-shaped fixtures including health/recovery and assert per-provider status, action text, overall state, and exit code for configured-required and bootstrap scenarios.

### Task 10: xAI Identity Validation on Every Accepted Frame

**Files:**
- Modify: `src/providers/xai.ts`
- Modify: `tests/unit/xai-adapter.test.ts`

**Behavior:**
- Define and validate identity locations for every accepted xAI record type.
- If an allowed `user` or non-init `system/compact_boundary` frame carries a documented model identity, it must be exactly the selected model or exact `${selected}-build`.
- Reject substitute, prefix/suffix lookalike, or unexpected identity-bearing fields fail-closed while preserving identity-free documented frames.

**Tests:**
- First witness accepted user and compact-boundary frames carrying `grok-4.3` while the stream completes.
- Cover selected, exact build, `grok-4.3`, and `grok-4.6-build-extra` independently for both frame types, plus identity-free valid frames.

### Task 11: Unreleased Changelog Provenance

**Files:**
- Modify: `CHANGELOG.md`

**Behavior:**
- Replace the false no-changes placeholder with a concise Unreleased summary of diagnostic persistence and provider validation work.
- Explicitly state that these changes are not part of the already-published beta.16 asset and do not alter its checksum.
- Do not edit beta.16 release notes, version manifests, package artifacts, or checksums.

### Task 12: Final Reverification, Review, and Controlled Smoke

- Run focused prerequisite and xAI suites, the combined high-risk provider/orchestrator suite, and a fresh standalone `npm run verify`.
- Regenerate the complete `origin/main..HEAD` package and obtain a fresh independent whole-branch review.
- Only after a clean review may the one approved live Full Council smoke run under unchanged target configuration.
- All no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.

## Whole-Branch Review Round 3 Remediation Addendum

The third whole-branch review at `7885b76` confirmed every prior finding was addressed, then found three additional Important provider-contract gaps and one Minor changelog-link defect. The controlled live smoke remains blocked.

### Task 13: Missing-xAI Installation Recovery Contract

**Files:**
- Modify: `src/providers/xai.ts`
- Modify: `tests/unit/xai-adapter.test.ts`
- Modify: `tests/unit/prerequisites.test.ts`

**Behavior:**
- Reconcile the real xAI missing-CLI detector output with prerequisite classification so an ordinary absent configured Grok CLI yields `install-required` and exact installation guidance.
- Prefer the provider detector's normal missing-executable/nonzero version check returning exact `install-provider`; do not broadly trust ambiguous `continue-without-role` records.
- Preserve fail-closed handling for retry, contradictory, empty, unsupported, or multi-action recovery shapes.
- Cover configured-required xAI and two-of-four bootstrap production-shaped scenarios, including status, action, report state, and exit code.

### Task 14: Gemini Invocation Identity-Evidence Agreement

**Files:**
- Modify: `src/providers/google-gemini.ts`
- Modify: `tests/unit/google-adapters.test.ts`
- Modify orchestration persistence tests only if needed to prove the safe mismatch code

**Behavior:**
- Separate optional usage parsing from identity validation.
- An identity-free documented response remains compatible.
- When top-level `model` or `stats.models` is present, every present identity source must agree with the selected model.
- Permit documented auxiliary statistics only when the selected model entry is valid.
- Contradictory identity must fail closed with an allowlisted safe diagnostic instead of falling back to estimated usage.

**Tests:**
- First witness substitute-only `stats.models` completing with estimated usage.
- Cover selected-plus-auxiliary success, selected top-level plus substitute-only stats rejection, substituted top-level plus selected stats rejection, substitute-only stats rejection, and identity-free success.

### Task 15: Symmetric xAI Per-Frame Identity Schema

**Files:**
- Modify: `src/providers/xai.ts`
- Modify: `tests/unit/xai-adapter.test.ts`

**Behavior:**
- Define one explicit identity schema for every accepted init, assistant, result, user, and compact-boundary frame.
- Validate each expected identity location and reject identity-bearing fields in every unexpected location unless the CLI formally documents that location.
- Preserve exact selected/exact-`-build` equivalence only and reject substitutes/build-extra lookalikes.

**Tests:**
- First witness contradictory top-level/nested identity fields on init, assistant, and result completing.
- Add a cross-product matrix injecting top-level `model`, `message.model`, and `modelUsage` into every non-owning frame with selected, exact-build, substitute, and build-extra values.

### Task 16: Changelog Reference Integrity

**Files:**
- Modify: `CHANGELOG.md`

**Behavior:**
- Add the missing beta.16 release-tag reference definition.
- Remove or neutralize the stale linked Unreleased reference while this branch remains local-only; do not invent a remote compare branch.
- Preserve the accurate Unreleased content and published beta.16 asset/checksum statements.

### Task 17: Final Verification, Review, and Controlled Smoke

- Run focused prerequisite, Gemini, xAI, and orchestration persistence suites; the combined high-risk suite; and standalone `npm run verify`.
- Regenerate the full `origin/main..HEAD` package and obtain another independent whole-branch review.
- Only a clean review permits the one approved live Full Council smoke under unchanged target configuration.
- All no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.

## Whole-Branch Review Round 4 Remediation Addendum

The fourth whole-branch review at `2031921` confirmed all previous findings were addressed and found two remaining Important diagnostic-contract gaps. The controlled live smoke remains blocked.

### Task 18: Gemini Diagnostic Causality

**Files:**
- Modify: `src/providers/google-gemini.ts`
- Modify: `tests/unit/google-adapters.test.ts`
- Modify: `tests/integration/orchestrator.test.ts`

**Behavior:**
- Separate invalid JSON/envelope, explicit provider error, and model-identity contradiction.
- Reserve `provider-identity-mismatch` only for actual present identity contradiction.
- Explicit provider errors and invalid non-identity envelopes fail closed with `provider-output-invalid` and never retain error text.
- Preserve valid identity-free and valid selected-identity responses.

**Tests:**
- First witness `{"response":"partial","error":{"message":"denied"}}` being labeled `provider-identity-mismatch`.
- Add exact adapter assertions for error, primitive/array, invalid identity, and valid identity-free envelopes.
- Add real-adapter orchestration persistence coverage proving `provider-output-invalid` and no raw message retention.

### Task 19: State-Aware Provider Invocation Result Contract

**Files:**
- Modify: `src/orchestration/orchestrator.ts`
- Modify: `tests/integration/orchestrator.test.ts`
- Modify shared provider result typing only if required for an explicit state contract

**Behavior:**
- A completed result must have a valid output, empty recovery, and no diagnostic.
- Any completed result carrying an allowlisted failure diagnostic is an invalid adapter result and becomes `provider-result-invalid`.
- Invalid completed results must never emit a completion event or role output.
- Preserve valid completed results and existing non-completed diagnostic precedence.

**Tests:**
- First witness a completed valid role response with `provider-invocation-failed` diagnostic completing successfully.
- Cover every allowlisted diagnostic on a completed result and assert malformed workflow state, `provider-result-invalid` in dashboard/summary, and no completion event.

### Task 20: Final Verification, Review, and Controlled Smoke

- Run focused Gemini and orchestration suites, combined high-risk provider/orchestration suite, and standalone `npm run verify`.
- Regenerate the entire `origin/main..HEAD` package and obtain another independent whole-branch review.
- Only a clean review permits the one approved live Full Council smoke under unchanged target configuration.
- All no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.

## Whole-Branch Review Round 5 Remediation Addendum

The fifth whole-branch review at `fa37a1a` confirmed all prior findings were addressed and found three additional Important lifecycle/diagnostic/recovery gaps plus one Minor catalog mismatch. The controlled live smoke remains blocked.

### Task 21: xAI Post-Terminal Lifecycle

**Files:**
- Modify: `src/providers/xai.ts`
- Modify: `tests/unit/xai-adapter.test.ts`

**Behavior:**
- Model the stream as explicit lifecycle states.
- After the first terminal assistant `end_turn`, accept exactly one following result and reject every other record.
- Preserve valid pre-terminal user, compact-boundary, and assistant tool-use sequences and ordinary terminal-plus-result completion.

**Tests:**
- First witness identity-valid user, compact-boundary, and assistant/tool-use records after `end_turn` being accepted.
- Cover post-terminal user, compact-boundary, assistant/tool-use, second init, and unknown record rejection independently.

### Task 22: Anthropic Identity Diagnostic Causality

**Files:**
- Modify: `src/providers/anthropic.ts`
- Modify: `tests/unit/anthropic-adapter.test.ts`
- Modify: `tests/integration/orchestrator.test.ts`

**Behavior:**
- Distinguish selected identity, absent/invalid identity evidence, and explicit contradiction.
- Explicit contradiction returns allowlisted `provider-identity-mismatch`.
- Invalid envelope/output or unusable absent identity returns `provider-output-invalid`.
- Never retain raw model/envelope text.

**Tests:**
- First witness substituted Anthropic identity persisting as `provider-output-invalid`.
- Add exact adapter tests and real-adapter orchestration persistence coverage for contradiction versus invalid/absent evidence with no leakage.

### Task 23: Interrupted Version-Probe Recovery Consistency

**Files:**
- Modify: `src/providers/anthropic.ts`
- Modify: `src/providers/openai.ts`
- Modify: `src/providers/xai.ts`
- Modify focused provider and prerequisite tests

**Behavior:**
- Anthropic and OpenAI version-probe timeout/cancellation return retry recovery; only ordinary nonzero/missing executable returns install-provider.
- Anthropic, OpenAI, and xAI validation preserve the detector's recovery when installed is false instead of manufacturing install-provider.
- Required transient provider status stays unknown/unsafe with no install guidance; ordinary missing remains install-required/action-required.

**Tests:**
- First witness Anthropic/OpenAI version timeout/cancel becoming install-required and affected validators overwriting retry.
- Add detection and validation timeout/cancel/nonzero cases for every affected provider and production-shaped prerequisite composition for Anthropic/OpenAI.

### Task 24: Codex Receipt Documentation Contract

**Files:**
- Modify: `docs/model-catalog.md`
- Modify: focused documentation tests

**Behavior:**
- State the real contract: a completed JSONL turn may remain authoritative across post-turn Windows cleanup timeout only when the exact receipt agrees.
- Missing or incomplete JSONL always fails closed; a receipt cannot replace it.
- Do not change release notes or runtime behavior.

### Task 25: Final Verification, Review, and Controlled Smoke

- Run focused xAI, Anthropic, OpenAI, prerequisites, orchestration, and documentation suites; combined high-risk suite; standalone `npm run verify`.
- Regenerate the full branch package and obtain another independent whole-branch review.
- Only a clean review permits the one approved live Full Council smoke under unchanged target configuration.
- All no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.

## Task 24 Review Remediation Addendum

The Task 24 documentation review found that the catalog now states the intended fail-closed receipt contract, but the isolated Codex probe still accepts completed JSONL after any non-canceled process failure and does not require the receipt to exist. The controlled live smoke remains blocked.

### Task 26: Enforce the Codex Receipt Contract

**Files:**
- Modify: `src/providers/openai.ts`
- Modify: `tests/unit/openai-adapter.test.ts`
- Modify Task 24 documentation only if the enforced wording needs precision

**Behavior:**
- Preserve ordinary successful completed JSONL without requiring a receipt.
- Override a failed process state only for a post-turn timeout whose JSONL is complete and whose exact per-run receipt exists and agrees with the completed output.
- Missing or incomplete JSONL, a missing or mismatched receipt after timeout, ordinary nonzero exit, and cancellation all fail closed with the existing safe process or receipt diagnostic/recovery contract.
- Preserve receipt cleanup and never persist receipt or provider output text in diagnostics.

**Tests:**
- First witness timed-out completed JSONL without a receipt and ordinary nonzero completed JSONL being accepted.
- Cover exact-receipt timeout success, missing-receipt timeout failure, mismatched-receipt timeout failure, ordinary nonzero failure even when a receipt agrees, cancellation failure, and ordinary successful completed JSONL.

### Task 27: Final Verification, Review, and Controlled Smoke

- Run focused xAI, Anthropic, OpenAI, prerequisites, orchestration, and documentation suites; combined high-risk suite; standalone `npm run verify`.
- Regenerate the full `origin/main..HEAD` package and obtain another independent whole-branch review.
- Only a clean review permits the one approved live Full Council smoke under unchanged target configuration.
- All no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.

## Whole-Branch Review Round 6 Remediation Addendum

The sixth whole-branch review at `59e8878` confirmed every prior finding was addressed and found three additional Important fail-open parser-shape gaps plus one Minor interruption-recovery defect. The controlled live smoke remains blocked.

### Task 28: OpenAI Nested Item Shape Validation

**Files:**
- Modify: `src/providers/openai.ts`
- Modify: `tests/unit/openai-adapter.test.ts`

**Behavior:**
- Validate every `item.completed` payload before interpreting or ignoring it.
- Reject a missing, null, primitive, array, or otherwise unrecognized/invalid item instead of allowing another valid message in the stream to mask it.
- Preserve documented valid progress and agent-message events and return a narrow safe stream diagnostic without retaining raw content.

**Tests:**
- First witness a malformed nested item followed by a valid message and completed turn being accepted.
- Cover mixed streams containing missing, null, primitive, array, unknown, and malformed recognized item payloads, while preserving known valid item types.

### Task 29: Anthropic Contradictory Error Envelope

**Files:**
- Modify: `src/providers/anthropic.ts`
- Modify: `tests/unit/anthropic-adapter.test.ts`

**Behavior:**
- Treat a present provider error field as incompatible with a success envelope even when success subtype and `is_error:false` are present.
- Return `malformed-response` with `provider-output-invalid` and never retain error content.
- Preserve valid prose and structured-output success envelopes.

**Tests:**
- First witness a success envelope carrying `error:{message:"denied"}` being accepted.
- Cover contradictory prose and structured-output envelopes plus ordinary successes and non-leakage.

### Task 30: xAI Assistant Content-Block Contract

**Files:**
- Modify: `src/providers/xai.ts`
- Modify: `tests/unit/xai-adapter.test.ts`

**Behavior:**
- Define and enforce the allowed assistant content-block shapes for pre-terminal and terminal lifecycle states.
- Preserve verified valid pre-terminal text/thinking/tool-use behavior.
- Reject error, unknown, malformed, and terminal tool-use/inconsistent blocks with `xai-stream-terminal-invalid` when they contradict terminal completion.
- Never retain raw block contents.

**Tests:**
- First witness an error block plus matching text under `end_turn` being accepted.
- Cover error, unknown, malformed, and tool-use blocks across pre-terminal and terminal stop reasons, preserving only documented valid combinations.

### Task 31: Gemini Interrupted Access Recovery

**Files:**
- Modify: `src/providers/google-gemini.ts`
- Modify: `tests/unit/google-adapters.test.ts`

**Behavior:**
- Return retry recovery for timed-out or canceled Gemini access probes.
- Preserve authentication recovery for ordinary probe rejection where it remains causal.

**Tests:**
- First witness timeout and cancellation returning authenticate recovery.
- Add exact timeout, cancellation, and ordinary nonzero recovery assertions.

### Task 32: Final Verification, Review, and Controlled Smoke

- Run focused provider/orchestration/recorder/documentation suites, standalone `npm run verify`, and dashboard browser verification.
- Regenerate the full `origin/main..HEAD` package and obtain another independent whole-branch review that re-verdicts every prior finding and performs a fresh adversarial pass.
- Only a clean review permits the one approved live Full Council smoke under unchanged target configuration.
- All no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.

## Whole-Branch Review Round 7 Remediation Addendum

The seventh whole-branch review at `4143c4b` confirmed every prior Round 1-6 finding was addressed and found four additional Important success/error and identity-evidence gaps. The controlled live smoke remains blocked.

### Task 33: Gemini Access Terminal Agreement

**Files:**
- Modify: `src/providers/google-gemini.ts`
- Modify: `tests/unit/google-adapters.test.ts`

**Behavior:**
- Validate the documented Gemini terminal success arm, including structurally valid `stats.models` identity evidence.
- Reject substitute-only terminal stats, malformed selected/auxiliary stats, and a success result that owns error evidence.
- Preserve valid selected and selected-plus-valid-auxiliary stats and Task 31 interruption recovery precedence.

### Task 34: OpenAI Success-Record Failure Evidence

**Files:**
- Modify: `src/providers/openai.ts`
- Modify: `tests/unit/openai-adapter.test.ts`

**Behavior:**
- Reject own failure-only `error` or impossible failed-status evidence on recognized success items and `turn.completed`.
- Preserve harmless documented metadata, the exact 0.148.0 item shapes, and the narrow legacy ID-less agent-message exception.
- Return a narrow safe diagnostic without retaining error or answer content.

### Task 35: xAI Owning-Frame Error Agreement

**Files:**
- Modify: `src/providers/xai.ts`
- Modify: `tests/unit/xai-adapter.test.ts`

**Behavior:**
- Reject own error evidence on accepted init, assistant frame, assistant message, and result surfaces.
- Reject documented failure-only `errors[]` on a claimed successful result.
- Preserve inherited-property safety, valid signed/error-free content blocks, nested web-search unavailable results, lifecycle, and identity diagnostic precedence.

### Task 36: Anthropic and Gemini Usage Identity Shape

**Files:**
- Modify: `src/providers/anthropic.ts`
- Modify: `src/providers/google-gemini.ts`
- Modify focused Anthropic and Gemini tests

**Behavior:**
- Treat a model-usage entry as identity evidence only when its provider-specific minimum documented structure is valid.
- Validate every auxiliary key/value entry instead of allowing malformed auxiliaries beside a selected placeholder.
- Reject blank keys, empty/malformed selected values, substitute-only meaningful evidence, and malformed auxiliaries.
- Preserve valid selected-only and selected-plus-valid-auxiliary usage and existing identity diagnostic causality.

### Task 37: Final Verification, Review, and Controlled Smoke

- Run focused provider/orchestration/recorder/documentation suites, standalone `npm run verify`, and dashboard browser verification.
- Regenerate the full `origin/main..HEAD` package and obtain another independent whole-branch review that re-verdicts all findings and performs a fresh adversarial pass.
- Only a clean review permits the one approved live Full Council smoke under unchanged target configuration.
- All no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.

## Whole-Branch Review Round 8 Remediation Addendum

The eighth whole-branch review at `d1699ed` confirmed every prior finding was addressed and found three additional Important pinned-schema ownership gaps. The controlled live smoke remains blocked.

### Task 38: Gemini Access Record Shapes

**Files:**
- Modify: `src/providers/google-gemini.ts`
- Modify: `tests/unit/google-adapters.test.ts`

**Behavior:**
- Validate required v0.51.0 schema-owned fields for every accepted access stream record: base timestamp; init session/model; message role/content; tool-use name/id/parameters; tool-result id/status/output; result status and the already-enforced terminal evidence.
- Keep provider parameter/output payloads opaque while validating their owning container types.
- Preserve lifecycle, identity, error/stats agreement, interruption recovery, and no-leak behavior.

### Task 39: OpenAI Terminal Usage and Nested MCP Ownership

**Files:**
- Modify: `src/providers/openai.ts`
- Modify: `tests/unit/openai-adapter.test.ts`

**Behavior:**
- Require `turn.completed` to own the complete v0.148.0 Usage shape with valid finite nonnegative numeric fields before accepting completion.
- Require nested MCP result to own `content` and nested MCP error to own `message` before accepting their producer arms.
- Preserve exact arm/status correlation, valid failed progress recovery, harmless metadata, and all existing process/identity/error/order causality.

### Task 40: Final Verification, Review, and Controlled Smoke

- Run focused provider/orchestration/recorder/documentation suites, standalone `npm run verify`, and dashboard browser verification.
- Regenerate the full `origin/main..HEAD` package and obtain another independent whole-branch review that re-verdicts all findings and performs a schema-grounded fresh pass.
- Only a clean review permits the one approved live Full Council smoke under unchanged target configuration.
- All no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.

## Whole-Branch Review Round 9 Remediation Addendum

The ninth whole-branch review at `f9edf99` confirmed every exact Round 1-8 finding was addressed and found six additional Important producer-schema and ownership gaps. The controlled live smoke remains blocked.

### Task 41: xAI Documented Empty Usage and Complete Owned Envelopes

**Files:**
- Modify: `src/providers/xai.ts`
- Modify: `tests/unit/xai-adapter.test.ts`

**Behavior:**
- Accept the documented successful `modelUsage: {}` case only when prior init and terminal assistant identity evidence already agree with the configured model; preserve rejection of nonempty substitute or contradictory model usage.
- Require every documented required assistant-message, content-block, and successful-result field to be owned and structurally valid, including the complete success envelope rather than a minimal locally synthesized subset.
- Add independent positive exact-documentation fixtures plus per-field deletion, inherited-property, primitive, unknown-arm, and contradictory-identity matrices.

### Task 42: Anthropic Complete Owned Authentication and Result Envelopes

**Files:**
- Modify: `src/providers/anthropic.ts`
- Modify: `tests/unit/anthropic-adapter.test.ts`

**Behavior:**
- Require authentication evidence to be owned and typed; inherited `loggedIn` or `authenticated` values must not certify access.
- Validate the complete installed `SDKResultSuccess` producer shape and own every required discriminator, result, telemetry, session, UUID, permission, and usage field before accepting completion.
- Preserve selected-model agreement, structured-output compatibility, interruption/process precedence, safe diagnostics, and no-leak behavior; add field-deletion and inheritance matrices independent of the production builder.

### Task 43: Gemini Exact Tool-Result Arms and Present Stats Validation

**Files:**
- Modify: `src/providers/google-gemini.ts`
- Modify: `tests/unit/google-adapters.test.ts`

**Behavior:**
- Enforce exact access-stream `tool_result` arms: success must not own error evidence, while error status must own a valid error payload; preserve opaque output payload compatibility where documented.
- Distinguish omitted invocation `stats` from present malformed stats. Omission remains compatible, while every present stats record must own and validate the full supported outer/models structure before identity and usage are consumed.
- Add formatter-grounded contradictory-arm tests, omitted-stats positives, and primitive/array/missing-field/malformed-entry negatives without leaking error payloads.

### Task 44: Shared Token-Usage Counter Ownership

**Files:**
- Modify: `src/providers/token-usage.ts`
- Modify: `tests/unit/token-usage.test.ts`
- Modify focused adapter tests where terminal exact-usage gates consume the shared parser

**Behavior:**
- Treat a provider counter as reported only when the accepted naming-scheme field is an own property with the existing valid numeric domain.
- Ignore inherited aliases and prevent inherited-only counters from producing exact billing telemetry or satisfying adapter terminal-usage gates.
- Preserve every accepted provider naming scheme, exact/partial/estimated classification, alias precedence, and safe normalization; cover all aliases with descriptor-safe inheritance matrices and adapter-level negative witnesses.

### Task 45: Final Verification, Review, and Controlled Smoke

- Run the focused provider/orchestration/recorder/documentation/package/catalog suites, standalone `npm run verify`, and dashboard browser verification.
- Regenerate the complete `origin/main..HEAD` package and obtain another fresh independent whole-branch review that re-verdicts Rounds 1-9 and performs another schema-grounded adversarial pass.
- Only a clean review permits the one approved live Full Council smoke under the unchanged target configuration and clean target repository.
- All no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.

## Whole-Branch Review Round 10 Remediation Addendum

The tenth whole-branch review at `22b880d` confirmed every exact Round 1-9 finding was addressed and found four additional Important correctness and runtime-compatibility gaps. The controlled live smoke remains blocked.

### Task 46: Gemini Invocation Ownership and Access Tool Correlation

**Files:**
- Modify: `src/providers/google-gemini.ts`
- Modify: `tests/unit/google-adapters.test.ts`

**Behavior:**
- Require invocation output/error producer fields to be owned; completion requires an own nonblank response while inherited values are ignored and owned error evidence retains diagnostic precedence.
- Track unique pending access-stream tool IDs, require each result to settle an existing use, support exact parallel settlement, and reject orphan, mismatched, duplicate, partial, pending-at-terminal, or pending-at-EOF lifecycles.
- Preserve exact local tool-result arms, session/order/identity/stats validation, compatible unknown extras, interruption recovery, and no-leak diagnostics.

### Task 47: xAI Complete Owned Init and User Envelopes

**Files:**
- Modify: `src/providers/xai.ts`
- Modify: `tests/unit/xai-adapter.test.ts`

**Behavior:**
- Require the init discriminator and every documented non-placeholder init field to be owned and correctly typed, including API key source, working directory, permission mode, tools, slash commands, MCP servers, skills, and UUID.
- Require user tool-result frames to own the documented parent tool-use ID and UUID in addition to the existing session/tool-result correlation fields.
- Preserve opaque nested containers where the producer does not publish an authoritative schema, intentional placeholder omissions, session/tool lifecycle, identity/usage, stop-sequence compatibility, and no-leak behavior.

### Task 48: Truthful Node Runtime Floor

**Files:**
- Modify: `package.json`
- Modify: `src/application/prerequisites.ts`
- Modify: focused prerequisite/package/documentation tests
- Modify: `README.md`, `docs/installation.md`, `docs/quick-install.md`, `docs/mac-install.md`, and any generated help text source that advertises the runtime floor

**Behavior:**
- Set one truthful Node minimum of `22.13.0`, matching the current direct dependency intersection.
- Parse and compare the complete semantic version in prerequisites rather than accepting every Node 22.x release by major alone.
- Report versions below the floor as action-required with consistent install/update guidance; accept the exact boundary and newer supported versions.
- Keep package lock/version metadata at `1.1.0-beta.16`; do not change dependencies or create a release artifact.

### Task 49: Final Verification, Review, and Controlled Smoke

- Run focused provider/orchestration/recorder/documentation/package/catalog/prerequisite suites, standalone `npm run verify`, and dashboard browser verification.
- Regenerate the complete `origin/main..HEAD` package and obtain a fresh independent whole-branch review that re-verdicts Rounds 1-10 and performs another correctness/compatibility pass.
- Only a clean review permits the one approved live Full Council smoke under the unchanged target configuration and clean target repository.
- All no-version, no-package, no-tag, no-push, no-publish, no-beta, and no-main-merge constraints remain binding.
