# Roles and Profiles

Three Aimigos separates implementation, independent review, and alternative analysis. Each role has an explicit provider and model assignment in `.three-aimigos/config.json`; assignments do not fall back silently.

## Architect

The Architect turns the objective and acceptance criteria into a concrete result. It can analyze context, identify assumptions and risks, and perform execution or correction work when the workflow phase allows writes and terminal use.

The Architect does not approve its own work. When an audit is required, its result goes to the Auditor. A `CHANGES_REQUIRED` verdict may return a structured Auditor handoff to the Architect for correction.

## Auditor

The Auditor is independent and read-only in every phase. It reviews evidence, files, verification, and stated acceptance criteria without editing the project or running mutating commands. The default configuration requires a different provider from the Architect to reduce shared failure modes.

An Auditor response has exactly one verdict:

- `APPROVED`: the reviewed result satisfies the available evidence and criteria.
- `CHANGES_REQUIRED`: bounded correction is possible and a decision or fix is needed.
- `BLOCKED`: the workflow cannot safely continue with the current inputs or access.

No Auditor response means no approval. A tool error, missing response, or other role's confidence is not an Auditor verdict.

## Visionary

The Visionary explores alternatives, research, long-context questions, and accessible multimodal inputs. Its coordinator-owned authority is read-only: it cannot write files, mutate project state, or approve work. A provider host may use terminal commands for read-only inspection, so this role contract does not claim that every provider surface forbids terminal reads.

The Visionary cannot approve work. It can surface an option, assumption, or disagreement for the coordinator and Auditor to consider, but it cannot issue or replace an Auditor verdict. Media must actually be accessible through the selected provider command surface; a file name alone does not prove access.

## Focused

Focused runs one explicitly selected role:

```powershell
three-aimigos start "Review the authentication diff" --whole-repository --role auditor
```

The `--role <role>` flag is required for this profile. Focused is useful for a single implementation, review, or alternatives pass. The selected role keeps its normal authority and permission limits.

Like every executable profile in the current runtime, Focused requires explicit `--whole-repository` permission. `--path` remains visible in the CLI signature for future compatibility but cannot currently execute provider work.

## Standard

Standard is the default balanced workflow:

1. The Architect runs first.
2. The Visionary is included only when at least one `--capability` need is declared.
3. The Auditor is included when `--material` marks the deliverable as consequential.

Do not pass `--role` with Standard. Use `--material` for changes that need independent review and list capability needs only when they are actually required.

## Full Council

Full Council includes Architect, Auditor, and Visionary analysis, discloses the three-role coordination handoff, gives the handoff to the Architect for execution, and always requires an Auditor review. The profile must be enabled in project configuration.

Full Council increases context and provider use. It is appropriate when independent analysis from all three roles is worth the added latency and provider cost, not as an automatic choice for every task.

## Correction and disagreement limits

Project configuration caps correction at two audit rounds. Each round preserves Auditor read-only behavior and uses structured handoffs; it does not let the Visionary approve work or the Architect self-approve. If the Auditor still requires changes after the limit, the workflow returns a non-completed state for a user decision.

Disagreements are preserved in the result with each role's position and evidence. The coordinator does not erase disagreement by silently selecting another provider or model.
