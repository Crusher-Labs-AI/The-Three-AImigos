# Security Policy

## Supported versions

The project is available to authorized collaborators as the private `1.1.0-beta.10` GitHub prerelease. No npm version is currently published or supported for general use. Security fixes are made on the active development branch until a public prerelease policy is announced.

## Report a vulnerability privately

Do not open a public issue, pull request, discussion, or social post with vulnerability details.

When GitHub private vulnerability reporting is available for the public repository, use [Report a vulnerability](https://github.com/iambigd60/The-Three-AImigos/security/advisories/new). While the repository remains private, authorized collaborators should use the existing private project channel. If neither private route is available, ask maintainer `iambigd60` for a secure intake channel without including exploit details in the initial message.

Include only non-secret information needed to reproduce and assess the report:

- affected version, commit, platform, and host;
- impact and required attacker access;
- minimal reproduction steps or a sanitized proof of concept;
- whether provider calls, filesystem writes, or user interaction are required;
- suggested mitigation, if known.

Never send real credentials, provider account data, private repository content, or unredacted run records. Use synthetic data and remove identifiers.

## In scope

Reports are especially useful for:

- credential or sensitive-data disclosure;
- redaction bypasses in terminal output or run records;
- project path escape, link traversal, or unsafe filesystem replacement;
- receipt or recovery manipulation that can overwrite unowned files;
- unauthorized provider invocation, model substitution, or permission expansion;
- command injection or malformed provider output that crosses a trust boundary.

Provider service vulnerabilities, account disputes, pricing, and provider CLI defects should normally be reported to the provider. Report them here only when Three AImigos introduces or materially worsens the issue.

## Response expectations

The maintainer will handle reports on a best-effort basis, validate impact, coordinate a fix and disclosure when appropriate, and avoid publishing details before users have a reasonable remediation path. No response-time or bounty commitment is currently offered.

## Operational guidance

Use only provider CLIs and accounts you trust. Current executable workflows require whole-repository context, so proceed only when that scope is appropriate; otherwise stop. Review expected-call disclosures, avoid secrets in prompts, prefer summary or no retention, and inspect records before sharing them. See [Security and privacy](docs/security.md) for the runtime model and limits.
