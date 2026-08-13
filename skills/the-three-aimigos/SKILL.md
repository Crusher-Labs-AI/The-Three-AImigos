---
name: the-three-aimigos
description: Use when a user requests multi-role help, independent review, research or multimodal analysis, consequential development, or explicitly invokes Three AIMigos.
---

# The Three AIMigos

Use the installed `three-aimigos` CLI for every role invocation. Do not impersonate a configured role or call a provider tool directly. The CLI owns provider and model selection, process execution, retry limits, and audit loops.

## Known Unavailable Selection

If the selected provider or model is already known to be unavailable or inaccessible, respond:

```text
Run: three-aimigos doctor
Do not run three-aimigos start
```

Then run `three-aimigos models refresh` or `three-aimigos configure` if needed, or stop. Start only after configuration is usable. Never add any provider/model selection override flag to `three-aimigos start`, including `--model`, `--provider`, `--architect-model`, or any model/provider-style variant. Provider/model choices belong in `three-aimigos configure`. No silent fallback.

## Workflow

1. Run `three-aimigos status` in the project root. If the project is unconfigured, run `three-aimigos init` before any work.
2. Follow the [Routing policy](references/routing-policy.md). Obey the configured Focused, Standard, or Full Council profile; do not invent an unbounded workflow.
3. Invoke `three-aimigos start` with the exact objective and relevant flags only after configuration is usable. Let the CLI enforce assignments, permissions, context, and limits.
4. Present the CLI result using the [Response contracts](references/response-contracts.md).

## Role Boundaries

- The Architect owns implementation and verification.
- The Auditor stays read-only and reports exactly one verdict: `APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`.
- The Visionary handles research, multimodal analysis, and alternatives, and never approves work.

The active host coordinates the workflow; it is not another role. Keep the Auditor cross-provider by default. Never silently accept reduced review independence.

## Safety

Before unusually broad context or Full Council work, disclose the configured provider/model, shared context, and expected calls. Never expose or store credentials.

Stop when provider or audit limits are exhausted; do not retry indefinitely.
