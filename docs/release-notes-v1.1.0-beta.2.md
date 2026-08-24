# The Three AImigos 1.1.0-beta.2

`v1.1.0-beta.2` corrects model selection in the private beta. The `init` and `configure` wizards now expose 46 documented general-purpose, reasoning, and coding models across Anthropic, OpenAI, Google Gemini, and xAI instead of one baseline model per provider.

## What changed

- Anthropic: 10 active Claude models, including Fable, Opus, Sonnet, and Haiku versions.
- OpenAI: 23 current GPT, Codex, and o-series choices.
- Google Gemini: 10 current Pro, Flash, and Flash-Lite choices.
- xAI: Grok 4.6, Grok 4.3, and Grok Build 0.1.
- Alternate Claude, Codex, and Gemini selections now validate the exact chosen model.
- Grok selections can be verified against the installed CLI's model list without a model call.
- Codex authentication detection now handles `Logged in using ChatGPT` when the CLI writes it to stderr.

Retired, deprecated, invitation-only, media-only, embedding, moderation, and realtime endpoints are intentionally excluded. A catalog entry means the model is documented and compatible with the provider command shape; account access is still verified during setup, and no substitute model is selected silently.

## Install or update

Authorized collaborators can download and install the release assets:

```powershell
gh release download v1.1.0-beta.2 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.2.tgz" --pattern "SHA256SUMS.txt"
npm install -g .\the-three-aimigos-1.1.0-beta.2.tgz
three-aimigos --version
```

Verify the tarball against `SHA256SUMS.txt` before installation. Then run `three-aimigos configure` in an initialized project, or `three-aimigos init` in a new project, and choose **Show all compatible models**.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.2/docs/quick-install.md).

The repository and release remain private, and the npm package is not published.
