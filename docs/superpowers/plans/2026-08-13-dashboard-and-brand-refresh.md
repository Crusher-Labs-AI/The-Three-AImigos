# Dashboard and Brand Refresh Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship The Three Aimigos `0.2.0-alpha.0` as an installable local test package with consistent display branding, safe Windows PATH setup, live collaboration events, normalized token usage, and a secured Crusher Labs-themed dashboard.

**Architecture:** The existing orchestrator emits optional sanitized lifecycle events to an atomic project-local dashboard snapshot. A loopback-only keyed HTTP server exposes validated snapshot, history, provider-health, and configuration data to package-owned static dashboard assets; it has no mutation endpoints and cannot change workflow outcomes.

**Tech Stack:** TypeScript 6, Node.js 22 built-ins, Commander, Zod, Vitest, tsup, plain HTML/CSS/JavaScript, PowerShell, Playwright for release UI verification.

**Spec:** `docs/superpowers/specs/2026-08-13-dashboard-and-brand-refresh-design.md`

## Global Constraints

- The public display name is exactly `The Three Aimigos`; lowercase machine identifiers and `iambigd60/The-Three-AImigos` remain unchanged.
- The test release version is exactly `0.2.0-alpha.0`.
- The dashboard is local-only, read-only, loopback-bound, session-key protected, and adds no hosted infrastructure or telemetry.
- Dashboard recording is best-effort and must never change a valid workflow result, provider result, or Auditor verdict.
- Snapshots never store raw prompts, complete model responses, provider stderr, credentials, account identifiers, or absolute file paths.
- Token usage is labeled `exact`, `partial-estimate`, or `not-reported`; unavailable data is never represented as zero and currency cost is never estimated.
- No provider model call is made solely to test the dashboard.
- Production behavior changes use test-first red-green cycles.

---

### Task 1: Brand, Version, and Windows PATH Setup

**Files:**
- Create: `scripts/setup-path.ps1`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `README.md`
- Modify: `docs/*.md`
- Modify: `skills/the-three-aimigos/**/*.md`
- Modify: `.claude-plugin/*.json`
- Modify: `.codex-plugin/plugin.json`
- Modify: `gemini-extension.json`
- Modify: display strings in `src/**/*.ts` and `tests/**/*.ts`
- Test: `tests/unit/path-setup.test.ts`
- Test: `tests/unit/documentation.test.ts`
- Test: `tests/unit/skill-package.test.ts`

**Interfaces:**
- Consumes: existing package, plugin, skill, and documentation identifiers.
- Produces: `npm run setup:path`; version `0.2.0-alpha.0`; consistent `The Three Aimigos` display copy.

- [ ] **Step 1: Write failing branding and PATH tests**

Add documentation assertions that public prose contains `The Three Aimigos`, rejects `/Three AIMigos|Three AImigos/`, and still contains every stable identifier. Add a PowerShell source contract test that requires existing-directory checks, current-session PATH updates, user PATH persistence, case-insensitive deduplication, and command verification for `node`, `npm`, `git`, `claude`, `codex`, `gemini`, and `three-aimigos`.

```ts
expect(all).toContain("The Three Aimigos");
expect(all).not.toMatch(/Three AIMigos|Three AImigos/);
for (const stable of ["the-three-aimigos", "three-aimigos", ".three-aimigos", "iambigd60/The-Three-AImigos"]) {
  expect(all).toContain(stable);
}
```

- [ ] **Step 2: Run the focused tests and verify RED**

Run: `npm run test:run -- tests/unit/path-setup.test.ts tests/unit/documentation.test.ts tests/unit/skill-package.test.ts`

Expected: FAIL because `setup-path.ps1`, `setup:path`, version `0.2.0-alpha.0`, and normalized display copy do not exist yet.

- [ ] **Step 3: Implement the minimal safe PATH helper and brand update**

The PowerShell script must:

```powershell
$candidateDirectories = [System.Collections.Generic.List[string]]::new()
# Add parent directories from Get-Command results, npm prefix, and
# $env:USERPROFILE\.local\bin only when Test-Path confirms the directory.
# Update $env:Path for this process and EnvironmentVariableTarget.User.
# Compare with OrdinalIgnoreCase and never delete or reorder unrelated entries.
```

Set `package.json` and lockfile version to `0.2.0-alpha.0`, add:

```json
"setup:path": "powershell -NoProfile -ExecutionPolicy Bypass -File scripts/setup-path.ps1"
```

Include `scripts/setup-path.ps1` in the package files list. Mechanically change presentation-only `AIMigos` and `AImigos` spellings to `Aimigos`, then restore stable GitHub repository casing where necessary.

- [ ] **Step 4: Run focused tests and full verification**

Run: `npm run test:run -- tests/unit/path-setup.test.ts tests/unit/documentation.test.ts tests/unit/skill-package.test.ts`

Expected: PASS.

Run: `npm run verify`

Expected: all checks pass with version `0.2.0-alpha.0`.

- [ ] **Step 5: Commit**

```powershell
git add package.json package-lock.json scripts/setup-path.ps1 README.md docs skills .claude-plugin .codex-plugin gemini-extension.json src tests
git commit -m "feat: refresh Aimigos brand and setup path"
```

---

### Task 2: Normalized Token Usage

**Files:**
- Create: `src/providers/token-usage.ts`
- Modify: `src/providers/types.ts`
- Modify: `src/providers/anthropic.ts`
- Modify: `src/providers/openai.ts`
- Modify: `src/providers/google-gemini.ts`
- Modify: `src/providers/xai.ts`
- Test: `tests/unit/token-usage.test.ts`
- Test: `tests/unit/anthropic-adapter.test.ts`
- Test: `tests/unit/openai-adapter.test.ts`
- Test: `tests/unit/google-adapters.test.ts`
- Test: `tests/unit/xai-adapter.test.ts`

**Interfaces:**
- Consumes: structured provider CLI output already returned by `invoke`.
- Produces: `ProviderTokenUsageSchema`, `ProviderTokenUsage`, `estimateVisibleTextUsage(prompt, output)`, and optional `usage` on `ProviderInvocationResult`.

- [ ] **Step 1: Write failing normalized usage tests**

Cover exact non-negative integer parsing, rejected negative/fractional/contradictory totals, partial visible-text estimates, and not-reported behavior. Extend provider fixture tests with known supported structured usage fields.

```ts
expect(parseTokenUsage({ input_tokens: 10, output_tokens: 4, total_tokens: 14 })).toEqual({
  inputTokens: 10,
  outputTokens: 4,
  totalTokens: 14,
  reporting: "exact"
});
expect(parseTokenUsage({ input_tokens: -1 })).toBeUndefined();
```

- [ ] **Step 2: Run focused tests and verify RED**

Run: `npm run test:run -- tests/unit/token-usage.test.ts tests/unit/anthropic-adapter.test.ts tests/unit/openai-adapter.test.ts tests/unit/google-adapters.test.ts tests/unit/xai-adapter.test.ts`

Expected: FAIL because normalized token types and parser do not exist.

- [ ] **Step 3: Add the usage contract and strict parsers**

```ts
export const ProviderTokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  cachedInputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
  reporting: z.enum(["exact", "partial-estimate", "not-reported"])
}).strict();
```

Provider adapters map only known structured fields. If exact usage is absent after a successful invocation, use `estimateVisibleTextUsage(request.prompt, output)` and label it `partial-estimate`; never inspect repository files or hidden provider state for estimation. Failed invocations have `not-reported` usage or omit usage consistently according to the tests.

- [ ] **Step 4: Run focused tests and full verification**

Run the focused command from Step 2, then `npm run verify`.

Expected: PASS with no raw usage envelope or secrets exposed.

- [ ] **Step 5: Commit**

```powershell
git add src/providers tests/unit
git commit -m "feat: normalize provider token usage"
```

---

### Task 3: Live Workflow Events and Atomic Dashboard Snapshots

**Files:**
- Create: `src/dashboard/contracts.ts`
- Create: `src/dashboard/snapshot-store.ts`
- Modify: `src/config/paths.ts`
- Modify: `src/orchestration/orchestrator.ts`
- Modify: `src/orchestration/contracts.ts`
- Modify: `src/application/start.ts`
- Modify: `src/cli.ts`
- Modify: `src/runtime/run-recorder.ts`
- Test: `tests/unit/dashboard-snapshot.test.ts`
- Test: `tests/integration/orchestrator.test.ts`
- Test: `tests/unit/run-recorder.test.ts`

**Interfaces:**
- Consumes: `WorkflowRequest`, `WorkflowResult`, configured roles, and normalized provider usage from Task 2.
- Produces: `DashboardEvent`, `DashboardSnapshot`, `createDashboardObserver(root, request)`, and optional `onEvent(event)` on `WorkflowDependencies`.

- [ ] **Step 1: Write failing event and snapshot tests**

Cover ordered start/role/handoff/audit/completion events, at most 100 activity rows, relative/count-only file data, objective redaction and length bounds, usage aggregation quality, atomic snapshot writes, and observer failures that do not alter workflow outcomes.

```ts
const result = await runWorkflow(request, {
  ...dependencies,
  onEvent: () => Promise.reject(new Error("dashboard unavailable"))
});
expect(result.state).toBe("completed");
expect(result.responses.at(-1)?.verdict).toBe("APPROVED");
```

- [ ] **Step 2: Run focused tests and verify RED**

Run: `npm run test:run -- tests/unit/dashboard-snapshot.test.ts tests/integration/orchestrator.test.ts tests/unit/run-recorder.test.ts`

Expected: FAIL because dashboard event contracts and observer do not exist.

- [ ] **Step 3: Implement schemas, observer, and best-effort emission**

Use a discriminated union with fixed event text/categories rather than provider content. Invoke the observer through a guarded helper:

```ts
async function emit(event: DashboardEvent): Promise<void> {
  try { await dependencies.onEvent?.(event); } catch { /* workflow remains authoritative */ }
}
```

Write snapshots atomically with mode `0o600` under `.three-aimigos/dashboard/current.json`. Maintain only bounded, schema-validated data. Extend run summaries with optional usage only when it passes the normalized schema.

- [ ] **Step 4: Run focused tests and full verification**

Run the focused command from Step 2, then `npm run verify`.

Expected: PASS; fixture workflows produce observable transitions without changing existing results.

- [ ] **Step 5: Commit**

```powershell
git add src/dashboard src/config/paths.ts src/orchestration src/application/start.ts src/cli.ts src/runtime/run-recorder.ts tests
git commit -m "feat: record live Aimigos workflow activity"
```

---

### Task 4: Secured Local Dashboard Service

**Files:**
- Create: `src/dashboard/data-service.ts`
- Create: `src/dashboard/server.ts`
- Modify: `src/cli.ts`
- Test: `tests/unit/dashboard-data.test.ts`
- Test: `tests/integration/dashboard-server.test.ts`
- Test: `tests/integration/status.test.ts`

**Interfaces:**
- Consumes: validated snapshot store, existing run summaries, `loadProjectConfig`, and non-billable provider detection.
- Produces: `startDashboardServer(options): Promise<DashboardServer>` and CLI command `three-aimigos dashboard [--port <port>] [--no-open]`.

- [ ] **Step 1: Write failing authorization and endpoint tests**

Cover loopback binding, random session key, unauthorized `401`, fixed GET-only routes, `405` for mutation methods, no generic file access, required security headers, validated/redacted API output, an available ephemeral default port, explicit-port collision failure, and graceful close.

```ts
expect(server.address.host).toBe("127.0.0.1");
expect((await fetch(`${server.url}api/snapshot`)).status).toBe(401);
expect((await authorizedFetch("/../package.json")).status).toBe(404);
expect((await authorizedFetch("/api/snapshot", { method: "POST" })).status).toBe(405);
```

- [ ] **Step 2: Run focused tests and verify RED**

Run: `npm run test:run -- tests/unit/dashboard-data.test.ts tests/integration/dashboard-server.test.ts tests/integration/status.test.ts`

Expected: FAIL because the dashboard service and CLI command do not exist.

- [ ] **Step 3: Implement the read-only data service and HTTP server**

Expose only:

```text
GET /
GET /dashboard.css
GET /dashboard.js
GET /api/snapshot
GET /api/history
GET /api/providers
GET /api/config
```

Require the session key for every route, use fixed asset names rooted under the package-owned dashboard asset directory, and apply:

```text
Cache-Control: no-store
Content-Security-Policy: default-src 'none'; style-src 'self'; script-src 'self'; connect-src 'self'; img-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'
X-Content-Type-Options: nosniff
Referrer-Policy: no-referrer
```

Open the browser through a platform-safe argument-array process only after listening succeeds. `--no-open` skips it. Keep the CLI promise pending until shutdown and handle `SIGINT`/`SIGTERM` exactly once.

- [ ] **Step 4: Run focused tests and full verification**

Run the focused command from Step 2, then `npm run verify`.

Expected: PASS; all endpoints remain read-only and keyed.

- [ ] **Step 5: Commit**

```powershell
git add src/dashboard src/cli.ts tests
git commit -m "feat: add secure local dashboard service"
```

---

### Task 5: Crusher Labs Dashboard UI and CLI Integration

**Files:**
- Create: `assets/dashboard/index.html`
- Create: `assets/dashboard/dashboard.css`
- Create: `assets/dashboard/dashboard.js`
- Create: `tests/browser/dashboard.spec.ts`
- Create: `playwright.config.ts`
- Modify: `package.json`
- Modify: `package-lock.json`
- Modify: `src/dashboard/server.ts`
- Modify: `tests/integration/dashboard-server.test.ts`

**Interfaces:**
- Consumes: Task 4's four JSON endpoints.
- Produces: responsive live run, history, provider health, and configuration views matching the approved Crusher Labs terminal theme.

- [ ] **Step 1: Write failing asset and browser tests**

Asset tests require semantic landmarks, accessible navigation, no inline script/style, and stable hooks for live role states and usage quality. Browser tests at `1440x1024` and `390x844` require visible role cards, handoff rows, usage labels, provider/config views, nonblank rendering, and no horizontal overflow or overlapping bounding boxes.

- [ ] **Step 2: Run focused tests and verify RED**

Run: `npm run test:run -- tests/integration/dashboard-server.test.ts`

Run: `npx playwright test tests/browser/dashboard.spec.ts`

Expected: FAIL because packaged dashboard assets and browser config do not exist.

- [ ] **Step 3: Implement the approved UI**

Use the screenshot-approved direction: near-black green surfaces, monospaced text, cyan navigation, green healthy/completed states, orange active/action state, restrained borders, and responsive unframed layout. Poll active state without layout shifts. Render token usage labels literally as `exact`, `partial estimate`, `pending`, or `not reported`; never render missing values as `0`.

No frontend framework or runtime dependency is added. The UI uses text-safe DOM APIs (`textContent`) and does not insert API strings with `innerHTML`.

- [ ] **Step 4: Run focused browser and full verification**

Run the commands from Step 2, then `npm run verify`.

Expected: PASS at both viewports with saved screenshots under the ignored Playwright output directory.

- [ ] **Step 5: Commit**

```powershell
git add assets/dashboard playwright.config.ts package.json package-lock.json src/dashboard/server.ts tests
git commit -m "feat: add Crusher Labs dashboard interface"
```

---

### Task 6: Documentation, Package Archive, and Clean-Install Proof

**Files:**
- Modify: `README.md`
- Modify: `docs/installation.md`
- Modify: `docs/usage.md`
- Modify: `docs/security.md`
- Modify: `docs/troubleshooting.md`
- Modify: `CHANGELOG.md`
- Modify: `package.json`
- Modify: `.gitignore`
- Test: `tests/unit/documentation.test.ts`
- Test: `tests/unit/package.test.ts`

**Interfaces:**
- Consumes: all commands and assets from Tasks 1-5.
- Produces: complete testing instructions and a verified `the-three-aimigos-0.2.0-alpha.0.tgz` artifact outside Git tracking.

- [ ] **Step 1: Write failing documentation and package tests**

Require the dashboard command signature, PATH setup sequence, read-only/local-only security boundary, token quality labels, test-tarball install commands, and package inclusion of `assets/dashboard/*`, `scripts/setup-path.ps1`, compiled CLI, skills, manifests, and guides.

- [ ] **Step 2: Run focused tests and verify RED**

Run: `npm run test:run -- tests/unit/documentation.test.ts tests/unit/package.test.ts`

Expected: FAIL because final documentation and tarball checks are incomplete.

- [ ] **Step 3: Complete documentation and release metadata**

Document this exact Windows test flow:

```powershell
npm install -g .\the-three-aimigos-0.2.0-alpha.0.tgz
three-aimigos prerequisites
three-aimigos install --host all
three-aimigos dashboard
```

Explain that the archive is a local alpha test artifact, not an npm or marketplace publication. Add `*.tgz`, `test-results/`, and `playwright-report/` to `.gitignore`.

- [ ] **Step 4: Run full source verification and package inspection**

Run: `npm run verify`

Run: `npm pack --dry-run`

Expected: all checks pass and the expected files appear in the package list.

- [ ] **Step 5: Build and install the actual archive into an isolated prefix**

```powershell
npm pack
$testPrefix = Join-Path $env:TEMP ("three-aimigos-package-test-" + [guid]::NewGuid())
New-Item -ItemType Directory -Path $testPrefix | Out-Null
npm install --prefix $testPrefix --global .\the-three-aimigos-0.2.0-alpha.0.tgz
& (Join-Path $testPrefix "three-aimigos.cmd") --version
& (Join-Path $testPrefix "three-aimigos.cmd") prerequisites --json
```

Expected: version `0.2.0-alpha.0`; prerequisite output is valid JSON with exit `0`, `1`, or `2` according to the isolated machine state, without provider model calls.

- [ ] **Step 6: Verify dashboard startup from the installed archive**

Start `three-aimigos dashboard --no-open` from an initialized fixture project, read its printed keyed loopback URL, request the HTML and API endpoints, verify `200`, then stop it and verify the process exits cleanly.

- [ ] **Step 7: Record artifact integrity and commit source**

```powershell
Get-FileHash .\the-three-aimigos-0.2.0-alpha.0.tgz -Algorithm SHA256
git status --short
git add README.md docs CHANGELOG.md package.json .gitignore tests
git commit -m "docs: prepare Aimigos alpha test package"
```

Expected: the `.tgz` is ignored and not staged; all source and documentation changes are committed.
