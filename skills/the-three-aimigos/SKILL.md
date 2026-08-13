---
name: the-three-aimigos
description: Use when a user requests multi-role help, independent review, research or multimodal analysis, consequential development, or explicitly invokes Three AIMigos.
---

# The Three AIMigos

Use the installed `three-aimigos` CLI for every role invocation. Do not impersonate a configured role or call a provider tool directly. The CLI owns provider and model selection, process execution, retry limits, and audit loops.

## Workflow

Choose exactly one of these mutually exclusive branches:

### Known unavailable or inaccessible selection

1. Run exactly `three-aimigos doctor`.
2. Do not start.
3. Use `three-aimigos models refresh` or `three-aimigos configure` if needed, or stop. Make selection changes only through configure. No silent fallback.

### Otherwise: usable configuration

1. Run `three-aimigos status` in the project root. If the project is unconfigured, run `three-aimigos init` before any work.
2. Follow the [Routing policy](references/routing-policy.md). Obey the configured Focused, Standard, or Full Council profile; do not invent an unbounded workflow.
3. After status confirms usable configuration, invoke `three-aimigos start` with the exact objective and a whole-repository route from the policy. Let the CLI enforce assignments, permissions, context, disclosure, and limits.
4. Present the CLI result using the [Response contracts](references/response-contracts.md).

## Role Boundaries

- The Architect owns implementation and verification.
- The Auditor stays read-only and reports exactly one verdict: `APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`.
- The Visionary handles research, multimodal analysis, and alternatives, and never approves work.

The active host coordinates the workflow; it is not another role. Keep the Auditor cross-provider by default. Never silently accept reduced review independence.

## Safety

Every executable route uses whole-repository context and triggers the CLI's visible whole-repository disclosure before dispatch. Full Council additionally discloses its expected provider/model calls. For Focused and Standard, report only actual call context returned by the CLI; do not predict calls before dispatch. Never expose or store credentials.

Stop when provider or audit limits are exhausted; do not retry indefinitely.
