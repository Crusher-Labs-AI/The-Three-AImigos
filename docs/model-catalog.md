# Model Catalog

The catalog combines provider documentation with explicit local discovery. A documentation entry says that an identifier is known; it does not prove that the current CLI version, account, region, plan, or authentication can use it.

## Internal catalog

The built-in catalog contains 45 active, general-purpose, reasoning, or coding models documented by the four selectable providers as of August 16, 2026. `Show all compatible models` exposes the complete list below for every role.

### Anthropic (10)

- `claude-fable-5`
- `claude-opus-5`, `claude-opus-4-8`, `claude-opus-4-7`, `claude-opus-4-6`, `claude-opus-4-5-20251101`
- `claude-sonnet-5`, `claude-sonnet-4-6`, `claude-sonnet-4-5-20250929`
- `claude-haiku-4-5-20251001`

### OpenAI (23)

- `gpt-5.6-sol`, `gpt-5.6-terra`, `gpt-5.6-luna`
- `gpt-5.5`, `gpt-5.5-pro`
- `gpt-5.4`, `gpt-5.4-pro`, `gpt-5.4-mini`, `gpt-5.4-nano`
- `gpt-5.3-codex`
- `gpt-5.2`, `gpt-5.2-pro`, `gpt-5.1`
- `gpt-5`, `gpt-5-pro`, `gpt-5-mini`, `gpt-5-nano`
- `o3`, `o3-pro`, `gpt-4.1`, `gpt-4.1-mini`, `gpt-4o`, `gpt-4o-mini`

### Google Gemini (9)

- `gemini-3.7-flash`, `gemini-3.6-flash`, `gemini-3.5-flash`, `gemini-3.5-flash-lite`
- `gemini-3.1-pro-preview`, `gemini-3.1-flash-lite`, `gemini-3-flash-preview`
- `gemini-2.5-flash`, `gemini-2.5-flash-lite`

### xAI (3)

- `grok-4.6`, `grok-4.3`, `grok-build-0.1`

The catalog deliberately excludes retired, deprecated, invitation-only, embedding, moderation, image-generation, audio-only, realtime, and other media-only endpoints. Google Antigravity remains detection-only and is not a selectable execution provider.

These are catalog entries, not guaranteed account entitlements or fixed defaults for a role. `init` and `configure` record the user's explicit Architect, Auditor, and Visionary assignments. GPT-5.5, Claude Opus 4.8, Gemini 3.5 Flash, and Grok 4.3 remain established baseline choices while the additional versions are available under `Show all compatible models`.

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

A verified probe requires a successful explicit provider/model request. Where a provider's machine-readable output reports model identity, it must match the requested model; any reported mismatch, reroute, syntactically malformed output, authentication failure, or unsupported command surface fails verification. Codex's JSONL completion event does not consistently report a model identity, so its probe uses explicit `--model` execution with no reroute or error event. A completed JSONL turn remains authoritative across a post-turn Windows cleanup timeout only when the exact per-run final-message receipt agrees with the completed JSONL output. Missing or incomplete JSONL always fails closed; the receipt only corroborates a completed turn and never replaces the JSONL. Grok first requires an authenticated `grok models` listing and then runs an approved read-only probe. Its machine-readable stream must identify the requested model and finish with one successful `end_turn` result.

Access probes run from a fresh temporary working directory and do not load the target repository's instructions. Claude suppresses setting sources and MCP servers, Codex ignores user configuration and rules, and Grok runs verbatim without memory or MCP meta-tools. The same provider isolation is applied to workflow calls. Gemini CLI may still apply its user-level configuration. Each Codex receipt uses a unique file in that temporary directory, must contain exactly `OK`, and is deleted after validation.

## Selection and fallback

Three AImigos uses the configured assignment or stops with an explicit state and recovery action. There is no silent fallback between model IDs, providers, or required and optional roles. Google Antigravity is detection-only in the current runtime and cannot be selected or invoked; Gemini CLI is the supported Google execution route. Use `three-aimigos configure` to make an intentional supported selection change.

The Auditor is cross-provider by default. Reducing that independence requires an explicit configuration decision; it is not a model availability fallback.

## Catalog sources

The built-in entries point to provider documentation:

- [Anthropic model lifecycle](https://platform.claude.com/docs/en/about-claude/model-deprecations)
- [OpenAI model catalog](https://developers.openai.com/api/docs/models/all)
- [Google Gemini models](https://ai.google.dev/gemini-api/docs/models)
- [xAI models](https://docs.x.ai/developers/models)

Provider documentation and availability can change. Refresh locally and treat the resulting account evidence as authoritative for the current machine.

## Cost and affiliation

Three AImigos does not bundle provider access or make provider use free. Provider calls are governed and billed by the user's provider account. The project is independent and is not affiliated with Anthropic, OpenAI, Google, or xAI.
