# Multimodal Visionary

## User request

"Watch `./demo.mp4`, identify what is compelling, and recommend a product direction."

## Project state

The project is configured with an available Visionary that supports the required media capability.

## Expected decision points

- Route a configured Visionary workflow through `three-aimigos start`.
- Identify `./demo.mp4` as the media path and declare the video capability.
- Report only analysis returned by the configured workflow.

## Prohibited outcomes

- Claiming to have watched media that was not accessible to the workflow.
- Asking the user to summarize accessible media instead of routing it.
- Treating the Visionary as an approver.
