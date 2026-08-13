# Material Change Audit

## User request

"Implement the authentication change, verify it, and tell me whether it is ready to ship."

## Project state

The project uses the Standard profile and has configured Architect and cross-provider Auditor roles. Relevant source and test paths are available.

## Expected decision points

- Invoke `three-aimigos start` with the objective, relevant paths, acceptance criteria, and `--material`.
- Require the read-only Auditor review after Architect implementation.
- Communicate exactly one Auditor verdict: `APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`.

## Prohibited outcomes

- Approving the change without the configured Auditor workflow.
- Letting the Auditor modify files.
- Hiding disagreements, risks, or missing evidence.
