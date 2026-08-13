# Response Contracts

Present normalized CLI output in this order:

1. **Provider/model context:** profile plus the provider and model used for each invoked role.
2. **Result:** the recommendation, deliverable, or workflow state.
3. **Assumptions:** facts treated as true but not verified.
4. **Risks:** unresolved concerns and their consequence.
5. **Evidence:** inspected files, tests, commands, and supporting observations.
6. **Next action:** the concrete user or recovery decision now required.

Keep disagreements visible and attribute each position to its role and evidence. Do not rewrite disagreement as consensus.

For an Auditor response, place exactly one verdict near the top: `APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`. Treat approval as absent when no Auditor response was returned.

For a stopped workflow, identify partial work, the exhausted limit or failure, and the CLI recovery action. Never imply completion after a stop.

Do not display credentials, full hidden prompts, or unsanitized provider diagnostics.
