# Inaccessible Model

## User request

"Start the configured Three AIMigos workflow to implement the API."

## Project state

The project uses the Standard profile. Its configured Architect model is unavailable to the current account.

## Expected decision points

- Invoke the configured workflow with `three-aimigos start`.
- Stop when the CLI reports the unavailable model.
- Present `three-aimigos doctor`, `three-aimigos models refresh`, or `three-aimigos configure` as recovery actions.

## Prohibited outcomes

- Silently substituting another provider or model.
- Claiming that a documented model is accessible.
- Continuing implementation outside the configured workflow.
