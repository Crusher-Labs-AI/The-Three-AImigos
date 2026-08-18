# Response Contracts

Present normalized CLI output without filling in missing facts:

1. **Result:** workflow state.
2. **Profile:** the profile returned by the CLI.
3. **Provider/model context:** each actual provider call returned by the CLI, including role, provider, model, and phase. If no call was returned, do not invent one.
4. **Role responses:** for each response, show Result, Auditor verdict when present, Confidence, Evidence, Assumptions, Risks, Next action, Files, and Verification.
5. **Disagreements:** topic plus every role's position, evidence, and Auditor verdict when present.
6. **Recovery:** the CLI recovery actions for a stopped workflow.

Keep disagreements visible and attribute each position to its role and evidence. Do not rewrite disagreement as consensus.

For an Auditor response, place exactly one Auditor verdict near the top: `APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`. Treat approval as absent when no Auditor response was returned.

For a stopped workflow, identify partial work, the exhausted limit or failure, and the CLI recovery action. Never imply completion after a stop. Do not infer from host activity that a role succeeded or failed; only a normalized role response proves success. Do not ask the user to continue with a partial council. Stop and present the recorded recovery actions. Retry or reconfigure only when the user selects that CLI recovery action.

Do not display credentials, full hidden prompts, or unsanitized provider diagnostics.
