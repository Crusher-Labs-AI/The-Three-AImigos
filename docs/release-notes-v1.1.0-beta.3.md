# The Three AImigos 1.1.0-beta.3

`v1.1.0-beta.3` improves the first-run experience. Running `three-aimigos configure` in a project that has not been initialized now explains that initialization is required and gives the exact next command.

## What changed

- An uninitialized project now reports: `Project is not initialized. Run three-aimigos init first.`
- Unrelated internal errors remain redacted as `Error: command failed`.
- The complete 46-model catalog introduced in `v1.1.0-beta.2` remains available.

## Install or update

Authorized collaborators can download and install the release assets:

```powershell
gh release download v1.1.0-beta.3 --repo iambigd60/The-Three-AImigos --pattern "the-three-aimigos-1.1.0-beta.3.tgz" --pattern "SHA256SUMS.txt"
npm install -g .\the-three-aimigos-1.1.0-beta.3.tgz
three-aimigos --version
```

For a project that has never used The Three AImigos:

```powershell
Set-Location C:\path\to\your-project
three-aimigos init
```

Use `three-aimigos configure` only after initialization when changing an existing role or policy assignment.

For the complete Windows flow, see the [Quick Install](https://github.com/iambigd60/The-Three-AImigos/blob/v1.1.0-beta.3/docs/quick-install.md).

The repository and release remain private, and the npm package is not published.
