# Troubleshooting

Start with text diagnostics:

```powershell
three-aimigos doctor
```

For automation or a support attachment that has been reviewed for sensitivity:

```powershell
three-aimigos doctor --json
three-aimigos status --json
```

Both commands sanitize their output. Do not attach run records or provider output without reviewing them.

## `three-aimigos` is not found

The npm prerelease is not yet published and the source repository is private. Authorized repository collaborators should run the repository workflow:

```powershell
npm ci
npm run build
npm link
three-aimigos --version
```

After the public prerelease exists, the canonical command will be `npm install -g the-three-aimigos@next`.

## Configuration is unavailable

Run from the intended project root:

```powershell
three-aimigos init
three-aimigos doctor
```

If configuration is invalid or unsafe, do not hand-edit around schema errors. Use `three-aimigos configure`, restore a reviewed project configuration, or stop and investigate the file and path ownership.

## A provider needs installation or authentication

Follow the recovery line from `doctor`, use the provider's official installation instructions, complete sign-in in that provider CLI, and rerun `three-aimigos doctor`. Three AIMigos cannot supply missing account access and does not store provider credentials.

See [Installation](installation.md) for Codex, Claude Code, and Gemini CLI prerequisites. xAI/Grok is optional; configure another intentional role assignment rather than assuming optional access.

## A model is `known`, not `verified`

`known` means the identifier has a trusted source, not that the current account can use it. First refresh without calls:

```powershell
three-aimigos models refresh
```

If exact access must be tested and the potential charge is acceptable:

```powershell
three-aimigos models refresh --allow-probe
```

A failed probe remains unavailable. There is no silent fallback. Run `three-aimigos configure` to choose a different explicit assignment.

## The wrong Google backend is selected

Gemini CLI and Google Antigravity are separate backends. Run `three-aimigos configure` and select the intended backend, then run `three-aimigos doctor`. The alternate backend may be reported for recovery information, but it is not substituted automatically.

## Start reports a path scope limitation or permission denied

`--whole-repository` is currently required for executable provider workflows. The CLI keeps `--path <path>` in its future-compatible interface, but path-only starts fail closed before provider calls because configured provider command surfaces cannot enforce a narrow manifest.

An executable request must explicitly disclose repository scope:

```powershell
three-aimigos start "Inspect the project" --whole-repository
```

This is a current limitation, not a reason to broaden a request that should remain narrow. Do not add `--whole-repository` merely to bypass a path error. Links, traversal, inaccessible files, or a whole-repository request without the flag are also rejected.

## Media could not be analyzed

Confirm that the media exists, is within permitted context, and is supported by the configured provider command surface. Naming a missing or inaccessible file does not make it available. The tool must not claim that it watched or inspected media it could not access.

## A workflow timed out, failed, or returned malformed output

The result includes a state and recovery actions such as `retry`, `authenticate`, `choose-model`, `reconfigure-role`, or `stop`. Repair the named condition before rerunning. Current starts do not spend an automatic provider retry budget, and no failure is repaired by silently changing provider or model.

Material correction is limited to two audit rounds. If the result is `user-decision-required` or `blocked`, review the Auditor evidence and decide whether to change the objective, acceptance criteria, context, configuration, or implementation.

## Install retained a destination

Output such as `Unowned retained: codex` means a same-name path was not created by this install receipt. `Modified retained: codex` means a receipt-backed file no longer matches its recorded hash. The installer intentionally leaves both in place.

Inspect the destination and compare it with the canonical skill. Move or resolve the conflict yourself, then rerun a dry run:

```powershell
three-aimigos install --host codex --dry-run
```

Do not delete recovery artifacts until the related install or uninstall is understood.

## Uninstall preserved project data

That is the default. Preview explicit project configuration removal from the intended project root:

```powershell
three-aimigos uninstall --dry-run --remove-project-config
```

Only run the non-dry command when the project configuration should be removed. Modified host files remain retained.
