# Evidence report: intermittent `openai-stream-invalid-json`

Investigator: Grok (remote sandbox). Date: 2026-08-24.
Worktree requested: `C:\Users\iambi\OneDrive\Documents\ThreeAImigos\.worktrees\integrate-beta16-main` (HEAD e2f59c1). **This environment cannot open that path.**
GitHub default-branch snapshot of `iambigd60/The-Three-AImigos` (`src/providers/openai.ts`) is **older** than the brief (no `--output-schema`, no `--output-last-message`, no `powershellShellSnapshotWarning`, no distinct receipt diagnostics). Do not treat GitHub `main` as the investigation checkout.

No production code was modified. No `three-aimigos start`. No billable `codex exec` was run here (no local Codex 0.148.0 + user credentials on this host). Tasks 3–4 therefore have **no captured stdout**.

---

## Task 1 — warning sink (`WARN codex_core::...`)

**Answer: Codex 0.148.0 `codex exec` writes tracing to stderr, not stdout.** That is the same policy as current `openai/codex` main (`codex-rs/exec/src/lib.rs`).

Source (tag `rust-v0.148.0`, file header + init):

- Module contract: default mode: only the final message on stdout; `--json` mode: stdout **must** be valid JSONL, one event per line; **any other output must go to stderr**. `#![deny(clippy::print_stdout)]`.
- Tracing: `tracing_subscriber::fmt::layer().with_ansi(stderr_with_ansi).with_writer(std::io::stderr).with_filter(exec_stderr_env_filter())`.
- Default filter: `EXEC_DEFAULT_LOG_FILTER = "error,opentelemetry_sdk=off,opentelemetry_otlp=off"` unless `RUST_LOG` / `EnvFilter::try_from_default_env()` is set. **`WARN` tracing lines are therefore suppressed by default** and, when enabled, still target stderr.
- Operational warnings from exec itself use `eprintln!` (stderr): last-message write failures, empty last-message warning, config/rules/login errors, “Reading prompt from stdin...”.
- JSON-mode *application* warnings (config warning, deprecation, lagged in-process events, model reroute) are **not raw `WARN ...` text**. They are emitted as JSONL `item.completed` events whose details are an `ErrorItem { message }` via `EventProcessorWithJsonOutput::collect_warning` / `emit` (`println!` of `serde_json::to_string`). Those lines **parse as JSON** and would not produce `JSON.parse` failure.

Changelog `rust-v0.147.0...rust-v0.148.0` does not document a stdout↔stderr flip for tracing. The exec crate’s stderr writer is the documented contract for 0.148.0.

**Implication for the allowlist:** an exact-string allowlist on **stdout** for `WARN codex_core::...` only helps if something other than Codex’s own tracing subscriber writes that text onto the captured stdout pipe (child process inheriting stdout, a wrapper, or an older binary that violated the crate contract). Codex 0.148.0 itself should not put those lines on stdout.

---

## Task 2 — `--output-last-message` combined with `--output-schema`

**Answer: the two flags are independent and are supported together. The receipt is written only after a successful completed turn, in `print_final_output`, after the event loop and after `client.shutdown()`.**

Facts from 0.148.0:

- CLI: `--output-schema FILE` loads JSON and passes it as `TurnStartParams.output_schema`. `--output-last-message` / `-o FILE` is stored as `last_message_file` and handed to `EventProcessorWithJsonOutput::new`.
- Combining them does not skip schema or skip the receipt path. Fork-without-prompt is the only documented incompatibility (“Forking with output options requires a prompt”).
- Receipt write (`handle_last_message` → `std::fs::write`) happens in `print_final_output` **only if** `emit_final_message_on_shutdown` is true. That flag is set only on `TurnStatus::Completed`. Failed / interrupted turns set `emit_final_message_on_shutdown = false` and a unit test asserts a failed turn does **not** overwrite an existing last-message file.
- Write is synchronous `std::fs::write` before process exit after `print_final_output`. There is no async “write after exit” in this crate. If the process is killed, times out, or skips `print_final_output`, the tmpfile can be missing or empty.
- Empty-agent-message case: file is still written (empty) and a **stderr** warning is printed: `Warning: no last agent message; wrote empty content to ...`.

**Hypothesis (b) as “receipt never written while the model succeeded”:** possible only if the adapter inspects the file before `print_final_output`, the process is killed after JSONL `turn.completed` but before shutdown, write fails (then stderr would say so), or a failed-turn path ran despite rollout `task_complete`. It is **not** because `--output-schema` disables `--output-last-message`.

---

## Task 3 — reproduce adapter argv (not executed)

Not run. This sandbox is not the user machine, has no Codex 0.148.0 session auth for gpt-5.5, and must not spend the two-call budget against the user’s account.

Intended throwaway recipe (for Codex/Fable on the Windows worktree):

```
tmpdir = new empty directory (not a git project)
schema.json = trivial object schema
receipt.txt = empty path
codex exec --skip-git-repo-check --ignore-user-config --ignore-rules \
  --output-schema schema.json --output-last-message receipt.txt \
  --model gpt-5.5 --sandbox workspace-write --json -
# prompt on stdin; capture stdout bytes and stderr separately; record exit code
```

Stop after first failure; at most one retry if the first succeeds.

---

## Task 4 — feed capture through `codexOutput`

Not run (no capture).

GitHub `main` `codexOutput` (`JSON.parse` every non-empty line, no leading-preamble skip, no receipt): any non-JSON line throws → caller maps to `malformed-response`. That matches the *class* of `openai-stream-invalid-json` but is not the e2f59c1 / b4f3dd0 parser.

---

## Captured stdout

**None.** Policy and environment both blocked a live byte-exact capture.

---

## Receipt existence / equality

**Unknown** (no live run). Source prediction: after a clean completed turn and normal process exit, the receipt file should exist and equal the last `agent_message` text (schema-shaped JSON string), written at shutdown—not mid-stream.

---

## Named mechanism

**Primary: (a) and/or (c) — non-JSON bytes on the captured stdout pipe mid-stream or at a chunk/line boundary, not Codex’s own `WARN` tracing.**

Reasoning:

1. Leading-preamble tolerance + receipt proof (b4f3dd0) surviving as a live `openai-stream-invalid-json` means the bad line is **not only a leading banner**. That is exactly (a) or a parse that never reaches the receipt fallback (parse throws before receipt logic, or receipt missing so fallback is skipped).
2. Codex 0.148.0 tracing WARN is stderr + default-filtered to `error`, so the historical stdout allowlist is the wrong sink for *Codex’s* logger. Remaining stdout contaminants: **child tool processes inheriting stdout** (PowerShell snapshot / pwsh banners, Windows console noise), **CRLF / chunk-split lines** if the adapter does not reassemble on `\n` across `read` chunks (c), BOM only at start of stream (less likely after JSONL has started unless a second writer starts).
3. (b) is secondary: receipt is written late by design. If the adapter requires the receipt to forgive mid-stream junk, a timeout/kill after `task_complete` in the rollout but before `print_final_output` would still report `openai-stream-invalid-json` or `openai-receipt-missing` depending on e2f59c1’s order of checks. Rollout success does not prove the receipt file was flushed.

**Recommended next measurement (on the worktree, still no product change):** one throwaway `codex exec` with stdout and stderr in separate files; hexdump any non-`{` line on stdout; check receipt after **process exit**; replay that file through the e2f59c1 `codexOutput`. If stdout is clean JSONL and receipt matches, the live bug is in the process-runner (merged streams, truncated read, or not waiting for exit) — still (c), in the adapter’s capture layer rather than Codex.

Sources: `openai/codex` tag `rust-v0.148.0` (`codex-rs/exec/src/lib.rs`, `event_processor.rs`, `event_processor_with_jsonl_output.rs`); GitHub `iambigd60/The-Three-AImigos` default-branch `src/providers/openai.ts` (stale vs brief).

---

## Addendum — Rust `tracing_subscriber` stderr routing

`tracing_subscriber::fmt()` **defaults to stdout**. Codex `exec` overrides that.

0.148.0 `codex-rs/exec/src/lib.rs`:

```rust
let fmt_layer = tracing_subscriber::fmt::layer()
    .with_ansi(stderr_with_ansi)
    .with_writer(std::io::stderr)
    .with_filter(exec_stderr_env_filter());

let _ = tracing_subscriber::registry()
    .with(fmt_layer)
    .with(otel_tracing_layer)
    .with(otel_logger_layer)
    .try_init();
```

- Writer is stderr for every enabled event from this layer. There is no `with_writer(stdout)` in `openai/codex`.
- Default filter is `error,opentelemetry_sdk=off,opentelemetry_otlp=off` unless `RUST_LOG` is set. `WARN codex_core::...` is **off by default**.
- When enabled, default Full format is: `TIMESTAMP  WARN target: message`.
- `try_init()` is fallible; the error is discarded. If another subscriber was already installed with the library default (stdout), exec’s stderr layer never attaches and later `warn!` can hit stdout.
- Init is late in `run_main` (after config / OTEL). Events before init are usually discarded.
- JSON-mode application warnings are **not** tracing text; they are JSONL `ErrorItem` on stdout and will parse.
- Child processes do not use this subscriber; they inherit raw stdout/stderr fds.

So a raw `WARN codex_core::...` line in adapter-captured **stdout** is not Codex 0.148’s intended fmt routing. It is merged pipes, a pre-installed stdout subscriber, or a child writing to inherited stdout.

---

## Resolution addendum (Claude, same day, on the Windows worktree)

Grok's report was decisive twice over. Task 1 (Codex 0.148.0 keeps `--json` stdout as pure
JSONL, tracing to stderr and filtered off) eliminated Codex's own logger as the contaminant,
and the closing recommendation — "If stdout is clean JSONL and receipt matches, the live bug
is in the adapter's capture layer" — named the winning branch.

Measurements on the user machine (two `codex exec` calls, within budget):

1. First call failed on an invalid hand-written schema (`invalid_json_schema`) — self-inflicted,
   but confirmed the stdout contract: the API error arrived as parseable JSONL.
2. Second call, corrected schema, a forced PowerShell command execution: exit 0 in 17s,
   stdout 100% clean JSONL (6 events), stderr empty, receipt written and byte-correct.
   Codex is innocent.

The capture layer was then inspected: `src/runtime/process-runner.ts` applies
`redactSensitiveText` to stdout before any adapter parses it. Reproduced with the real
function: a `command_execution` event whose `aggregated_output` mentioned
`Authorization: Bearer ...` lost the remainder of its JSONL line (the pattern consumed
`[^\r\n]*` — the rest of the physical line, structural quotes and braces included), and one
ending in `ACCESS_TOKEN=...` lost its structural closing quote to an unquoted value pattern.
JSON.parse then fails: `openai-stream-invalid-json`, mid-stream, exit 0, content-dependent —
every live symptom. Mechanism: **(c), in the harness capture layer**, exactly as predicted.

Fixes (local commits, TDD red witnessed, 1,828/1,828 green):

- `f262ad2` — every unquoted redaction span now stops at `"` or `\`; secrets still mask
  (all prior redaction tests unchanged), JSON structure always survives. Protects all four
  provider adapters.
- `0b1339b` — the receipt is redacted identically before byte-comparison, closing the false
  `openai-receipt-mismatch` Grok's receipt-lifecycle analysis surfaced as a secondary risk.

Remaining live validation: the next authorized Full Council smoke (after the Gemini daily
quota resets) should show the Architect completing; the Auditor's `gemini-exit-quota`
classification was already verified live in the prior smoke.

---

## Release-gate smoke addendum (Claude, 2026-08-26, run `17a197aa`)

The redaction root cause above is CONFIRMED FIXED live: in the release-gate smoke the
Architect completed a full whole-repository analysis with no `openai-stream-invalid-json`,
and the Visionary completed alongside it. The remaining failure was the Auditor, and its
evidence chain closes the same way this file's did — by capturing real CLI behavior:

1. The Gemini session log for the smoke (`~/.gemini/tmp/postcrisp-phase-0-containment/chats/
   session-2026-08-26T14-55-*.jsonl`) shows the prompt delivered at 14:55:01Z and **no model
   response ever**, ending at 15:04:17Z — the second the workflow finished. Every recorded
   council session (Aug 20, Aug 24 ×4, Aug 26) has this identical signature.
2. Reproducing the adapter's exact argv (`gemini --prompt "" --model gemini-3.5-flash
   --output-format json --approval-mode plan`, prompt on stdin, postcrisp cwd) captured the
   live mechanism: Google answered 503 (`UNAVAILABLE`, "experiencing high demand") and 502
   (`Bad Gateway`), interleaved with undici `TypeError: fetch failed` transport errors; the
   CLI retried with backoff (hence 11s–9.3min silent failures) and exited nonzero. None of
   those texts matched an allowlisted exit class → generic `provider-invocation-failed`.
   Fixed in `8a9c999` with `gemini-exit-unavailable` and `gemini-exit-network` (patterns
   from the captured output; quota keeps precedence; raw output still never leaves the
   adapter).
3. Letting one full retry cycle run to exhaustion produced the terminal truth: HTTP 429,
   `Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests,
   limit: 20, model: gemini-3.5-flash` — **the API key is free-tier, 20 requests/day.** One
   council invocation's internal retry loop can consume the entire daily budget, which is
   why init's single-shot probes verify while council calls never complete. (The diagnostic
   capture itself consumed part of that day's budget and ended on the daily-quota message.)

Verdict: the OpenAI leg of this investigation is closed and validated live. The Gemini leg
is root-caused as an account-capacity constraint plus (now fixed) classification gaps; the
release gate is blocked on a capacity/configuration decision recorded in
`CURRENT-CHECKPOINT.md`, not on adapter code.
