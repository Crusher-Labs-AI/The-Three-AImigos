# Contributing

The repository and npm prerelease are not yet public. These instructions apply to authorized repository collaborators now and to external contributors after publication.

## Development setup

Use Node.js 22 or later and an existing checkout:

```powershell
npm ci
npm run build
npm run test:run
```

Use `npm link` only when the locally built CLI must be exercised as a command. Never commit generated `dist/`, `node_modules/`, machine state, run records, or credentials.

## Change workflow

1. Create a focused branch from the current reviewed base.
2. Write or update a test that expresses the public behavior.
3. Run it and confirm it fails for the intended missing behavior.
4. Make the smallest implementation or documentation change that passes.
5. Refactor only while the test remains green.
6. Run the complete verification gate before requesting review.

Tests must be deterministic and fixture-backed. Do not invoke live providers, depend on local authentication, require network access, publish packages, or change repository visibility. Never add a credential example to tests or documentation.

## Documentation changes

Public CLI, installation, role, model, privacy, cost, or recovery behavior must update the corresponding guide and `README.md` when navigation or quick-start behavior changes. Run the documentation contract directly:

```powershell
npm run test:run -- tests/unit/documentation.test.ts
```

The contract reads local files only. It verifies every public command, all host names and installation routes, model IDs, safety wording, official documentation links, and the absence of legacy branding.

## Verification

Run both release-facing checks:

```powershell
npm pack --dry-run
npm run verify
```

`npm run verify` runs type checking, linting, the build, and the complete test suite. Review the pack listing for missing or accidental files, including the README-linked `docs/` guides and top-level contribution, security, and changelog files. A green local run does not authorize publication, provider probes, a push, or a visibility change.

## Pull requests

Keep changes scoped and describe:

- the behavior and user impact;
- RED and GREEN evidence for behavior changes;
- validation commands and results;
- privacy, provider-cost, migration, or compatibility effects;
- any work deliberately left out.

Do not mix unrelated refactors into a documentation or behavior change. Preserve provider-owned authentication, explicit context scope, no silent fallback, Auditor read-only behavior, and receipt-backed installer ownership.

## Security reports

Do not disclose a suspected security vulnerability in a public issue or pull request. Follow [SECURITY.md](SECURITY.md).
