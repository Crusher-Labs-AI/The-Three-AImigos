# Task 10 Report: xAI Identity Validation on Every Accepted Frame

## Scope and base

- Base: `88ac211`
- Implementation commit: `cb4bb9c6ca838c18c837b92ca267229373a45c30` (`fix(xai): validate nonterminal frame identities`)
- Changed implementation/test files: `src/providers/xai.ts`, `tests/unit/xai-adapter.test.ts`

## RED

Before production code changed, added two independent tests containing a top-level `model: "grok-4.3"` on the documented nonterminal frame types:

- `user`
- non-init `system` with `subtype: "compact_boundary"`

`npm test -- tests/unit/xai-adapter.test.ts` then reported 79 passing and 2 failing tests (81 total). Both failing expectations required `malformed-response` with `xai-stream-model-mismatch`; each actually returned `state: "completed"`. This witnesses the original silent substitution acceptance.

## Accepted identity schema

- Existing documented locations stay unchanged: `system/init.model`, `assistant.message.model`, and the sole key in terminal `result.modelUsage`.
- On accepted non-init `system/compact_boundary` and `user` records, top-level `model` is optional. If present, it must be exactly the selected model or exactly `${selected}-build`.
- Identity-free `user` and `system/compact_boundary` records remain valid.
- `message.model` is assistant-only and `modelUsage` is result-only. Their presence on a `user` or `system/compact_boundary` record is rejected as an unexpected identity-bearing location.
- Substitutes and suffix extensions are rejected; no prefix matching or fallback is used.

## GREEN and verification

- After the minimal parser change, the two RED tests passed: 81/81 focused xAI tests.
- Expanded coverage independently tests selected, exact build, `grok-4.3`, `grok-4.6-build-extra`, and identity-free values for both accepted frame types, plus unexpected `message.model` and `modelUsage` locations.
- Final focused command: `npm test -- tests/unit/xai-adapter.test.ts` — 95/95 passed.
- `npm run verify` — typecheck, lint, build, and full suite passed: 33 files and 749 tests.
- Self-review: `git diff --check` passed; the change is limited to the documented xAI parser and its unit tests. The first full-gate attempt identified a test-table TypeScript inference issue, corrected by making the cases a readonly tuple (`as const`) before the final green run.

## Concerns

- No live xAI invocation was made: the task is verified against existing real-shaped local streaming fixtures and remains non-billable/offline.
- No model/version/package/tag/push/publish/target-configuration/main-merge changes were made.
