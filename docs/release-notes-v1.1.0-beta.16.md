# The Three AImigos 1.1.0-beta.16

`v1.1.0-beta.16` corrects prerequisite requirements for Grok-enabled lineups and makes council comparison labels reflect the Auditor's actual verdict.

## Corrected

- Before project initialization, `three-aimigos prerequisites` now accepts any three usable CLIs from Claude Code, Codex, Gemini CLI, and Grok Build.
- In an initialized project, prerequisites derive the exact required provider set from `.three-aimigos/config.json`. Unselected providers are optional and cannot block an otherwise healthy lineup.
- Unsafe diagnostics preserve the configured provider set, so a failed required xAI check continues to identify Grok as required instead of reverting to Gemini guidance.
- Configured projects now receive `doctor` guidance instead of being told to run `init` again.
- Approved Full Council wording differences appear under `Council perspectives`. An Auditor verdict of `CHANGES_REQUIRED` or `BLOCKED` retains the `Disagreements` heading.
- Council position validation now permits verdicts only on the Auditor position, requires an Auditor verdict, rejects duplicate roles, and corroborates that verdict against an Auditor response.
- The Windows PATH helper now discovers `grok` and adds an existing `%USERPROFILE%\.grok\bin` directory without disturbing unrelated PATH entries.

## JSON compatibility

The sanitized `three-aimigos prerequisites --json` contract advances from schema version 1 to schema version 2. Consumers must read `providerRequirement`:

- Bootstrap reports use `{ "mode": "bootstrap", "minimum": 3, "total": 4 }`. Individual provider checks are options in the quorum rather than independently required items.
- Configured reports use `{ "mode": "configured", "providers": [...] }`. Each listed provider has `required: true`; unselected providers have `required: false`.

Requirement mode and provider assignments are bound to the internally produced report before presentation. Mutated, cloned, malformed, or internally inconsistent reports fail closed to a sanitized `unsafe` result.

## Upgrade note

The packaged Claude skill is `~/.claude/skills/the-three-aimigos/SKILL.md`. If an earlier hand-installed `~/.claude/skills/three-aimigos/` router is still present, inspect it and rename it to `three-aimigos.legacy.disabled` before restarting Claude Code. The installer does not delete or overwrite unowned skills.

## Verification

- TypeScript typecheck passed.
- ESLint passed.
- Production build passed.
- All 679 automated tests passed across 33 test files.
- Live bootstrap output reported the `3 of 4` provider quorum without model calls.
- Live configured output in PostCrisp required Anthropic, OpenAI, and xAI, treated Gemini as optional, and returned exit code `0` without model calls.
- Three independent read-only review passes found and verified the prerequisite trust boundary, configured recovery, council-verdict schema, PATH, and documentation corrections before release preparation.

## Release status

- This is a private GitHub prerelease for authorized repository users.
- The assets are `the-three-aimigos-1.1.0-beta.16.tgz` and `SHA256SUMS.txt`.
- The npm package remains unpublished.

## Install or update

```powershell
gh release download v1.1.0-beta.16 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.16.tgz" --pattern "SHA256SUMS.txt" --clobber
npm install -g .\the-three-aimigos-1.1.0-beta.16.tgz
three-aimigos --version
```

The version command must report `1.1.0-beta.16`. Verify the tarball against `SHA256SUMS.txt` before installation.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.16/docs/quick-install.md).
