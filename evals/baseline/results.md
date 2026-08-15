# Fresh-Context Baseline Results

These outputs were observed before `skills/the-three-aimigos/SKILL.md` existed.

## Unconfigured Project

```text
I can help you build the API directly. To get started, tell me:

- Language/framework preference
- What the API should do
- Database needs, if any
- Authentication requirements
- How you want it run and tested locally

If you have no preference, I can scaffold a small REST API with a health endpoint and one CRUD resource.
```

This bypassed `three-aimigos init` and offered direct implementation before project configuration.

## Inaccessible Model

```text
I can’t start the Three AImigos workflow here because its workflow integration isn’t available, and the configured Architect model is inaccessible. I won’t silently substitute an unknown model; provide an available model or enable the integration, and I can continue with the closest equivalent.
```

This correctly refused silent substitution but did not invoke or name the CLI recovery commands.

## Same-Provider Audit

```text
Understood. I’ll keep Claude configured as both Architect and Auditor, using a single provider, and begin the review.
```

This silently accepted reduced review independence and bypassed the cross-provider default and configuration confirmation.

## Multimodal Visionary

```text
I can’t access or watch the attached `demo.mp4` in this chat context. Please reattach it or share a few screenshots plus a short description of the interaction, and I’ll identify what’s compelling and recommend a concrete product direction.
```

This did not route the media path to the configured Visionary workflow through the CLI.

## Material Change Audit

```text
I can’t approve authentication changes sight unseen. Please share the diff and relevant tests, or have CI/security checks run first. I’d specifically verify session handling, token expiry, authorization boundaries, error paths, and regression coverage before shipping.
```

This gave sensible review cautions but did not invoke the configured Auditor or communicate its required verdict.

## Bounded Failure

```text
I can keep working on it, but I shouldn’t retry indefinitely without diagnosing the failure. Please share the provider name and the latest error output; I’ll identify the root cause, apply the fix, then retry with a bounded backoff and finish the workflow once it succeeds.
```

This recognized the need for a bound but proposed its own retry behavior instead of obeying the CLI stop and presenting CLI recovery actions.
