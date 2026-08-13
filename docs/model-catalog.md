# Model Catalog

The catalog combines provider documentation with explicit local discovery. A documentation entry says that an identifier is known; it does not prove that the current CLI version, account, region, plan, or authentication can use it.

## Internal catalog

| Provider | Display name | Model ID | Initial state | Notes |
| --- | --- | --- | --- | --- |
| Anthropic | Claude Opus 4.8 | `claude-opus-4-8` | `known` | Claude Code provider |
| OpenAI | GPT-5.5 | `gpt-5.5` | `known` | Codex provider |
| Google | Gemini 3.5 Flash | `gemini-3.5-flash` | `known` | Gemini CLI provider |
| xAI | Grok 4.3 | `grok-4.3` | `known` | Optional provider |

These are catalog entries, not guaranteed defaults for a role. `init` and `configure` record the user's explicit Architect, Auditor, and Visionary assignments.

## Availability states

- **`known`:** an official source or safe local discovery exposed the model identifier, but current account access has not been proven.
- **`verified`:** an explicit CLI or account discovery check confirmed the exact provider and model for this local environment.
- **Unavailable during a probe:** the check could not confirm exact access. The CLI reports recovery rather than treating another model as equivalent.

Docs-only models remain known until CLI/account discovery verifies access. A successful provider login alone does not upgrade every model to `verified`.

## Refresh and verification

Refresh catalog data without model calls:

```powershell
three-aimigos models refresh
```

Allow bounded access probes only after reviewing the provider and cost impact:

```powershell
three-aimigos models refresh --allow-probe
```

The second command can consume subscriptions, credits, or API charges. Its result is a transient diagnostic for that command only: the current runtime does not persist probe verification and the command does not configure or change role assignments. Use `three-aimigos init` or `three-aimigos configure` for assignments, and expect later commands to perform their own required validation.

A verified probe requires a successful explicit provider/model request. Where a provider's machine-readable output reports model identity, it must match the requested model; any reported mismatch, reroute, malformed output, authentication failure, or unsupported command surface fails verification. Codex's JSONL completion event does not report a model identity, so its probe instead requires successful explicit `--model` execution with no reroute or error event.

Access probes run from a fresh temporary working directory. They do not load the target repository's instructions, configuration, hooks, or plugins; the provider's own user-level configuration can still apply.

## Selection and fallback

Three AIMigos uses the configured assignment or stops with an explicit state and recovery action. There is no silent fallback between model IDs, providers, or required and optional roles. Google Antigravity is detection-only in the current runtime and cannot be selected or invoked; Gemini CLI is the supported Google execution route. Use `three-aimigos configure` to make an intentional supported selection change.

The Auditor is cross-provider by default. Reducing that independence requires an explicit configuration decision; it is not a model availability fallback.

## Catalog sources

The built-in entries point to provider documentation:

- [Anthropic models](https://platform.claude.com/docs/en/about-claude/models/overview)
- [OpenAI GPT-5.5](https://developers.openai.com/api/docs/models/gpt-5.5)
- [Google Gemini models](https://ai.google.dev/gemini-api/docs/models)
- [xAI models](https://docs.x.ai/developers/models)

Provider documentation and availability can change. Refresh locally and treat the resulting account evidence as authoritative for the current machine.

## Cost and affiliation

Three AIMigos does not bundle provider access or make provider use free. Provider calls are governed and billed by the user's provider account. The project is independent and is not affiliated with Anthropic, OpenAI, Google, or xAI.
