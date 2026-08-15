# The Three AImigos v1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build and publish The Three AImigos as a tested multi-host plugin containing one shared Agent Skill and a TypeScript orchestration CLI.

**Architecture:** A single Node.js package owns deterministic configuration, provider discovery, subprocess invocation, model selection, workflow orchestration, and privacy-preserving records. Codex, Claude Code, and Gemini-compatible manifests package one shared skill that delegates to the CLI; provider differences stay behind adapter interfaces.

**Tech Stack:** Node.js 22+, TypeScript 6, npm, Commander, Inquirer, Zod, Execa, Vitest, tsup, GitHub Actions, Agent Skills, Codex plugins, Claude Code plugins, Gemini CLI extensions.

## Global Constraints

- Source repository: `https://github.com/iambigd60/The-Three-AImigos`.
- npm package and executable: `the-three-aimigos` / `three-aimigos`.
- Required providers: Anthropic, OpenAI, and Google; xAI/Grok is optional.
- Roles: Architect, Auditor, and Visionary.
- The Auditor is read-only and cross-provider by default.
- No silent provider or model fallback.
- No credential storage, hosted backend, or telemetry in version 1.
- Default records omit full prompts, responses, and file contents.
- Support Windows 11, current supported macOS, and supported Linux distributions.
- Use one canonical `skills/the-three-aimigos/SKILL.md`; host manifests may not fork its behavior.
- Follow RED-GREEN-REFACTOR for production code and baseline-before-skill evaluation for the Agent Skill.
- Keep the GitHub repository private during development; make it public only after all release gates pass.
- Use the MIT License.

---

## Planned File Structure

```text
The-Three-AImigos/
  .claude-plugin/
    marketplace.json
    plugin.json
  .codex-plugin/
    plugin.json
  .github/workflows/
    ci.yml
    release.yml
  docs/
    installation.md
    model-catalog.md
    roles.md
    security.md
    troubleshooting.md
    usage.md
  evals/
    cases/
    baseline/
  skills/the-three-aimigos/
    SKILL.md
    references/
      response-contracts.md
      routing-policy.md
  src/
    application/
      configure.ts
      doctor.ts
      init.ts
      install.ts
      models.ts
      start.ts
      status.ts
      uninstall.ts
    catalog/
      catalog.ts
      official-models.ts
      recommend.ts
      types.ts
    config/
      paths.ts
      schema.ts
      store.ts
    orchestration/
      context.ts
      contracts.ts
      orchestrator.ts
      profiles.ts
    providers/
      anthropic.ts
      google-antigravity.ts
      google-gemini.ts
      openai.ts
      registry.ts
      types.ts
      xai.ts
    runtime/
      process-runner.ts
      redact.ts
      run-recorder.ts
    ui/
      presenter.ts
      wizard.ts
    cli.ts
  tests/
    fixtures/bin/
    integration/
    unit/
  .gitignore
  CHANGELOG.md
  CONTRIBUTING.md
  LICENSE
  README.md
  SECURITY.md
  eslint.config.js
  gemini-extension.json
  package-lock.json
  package.json
  tsconfig.json
  tsup.config.ts
  vitest.config.ts
```

## Task 1: Repository and Package Foundation

**Files:**
- Create: `package.json`
- Create: `package-lock.json`
- Create: `tsconfig.json`
- Create: `tsup.config.ts`
- Create: `vitest.config.ts`
- Create: `eslint.config.js`
- Create: `.gitignore`
- Create: `src/cli.ts`
- Create: `tests/integration/cli-version.test.ts`
- Modify: Git branch and remote configuration

**Interfaces:**
- Produces executable `three-aimigos` from `dist/cli.js`.
- Produces npm scripts `build`, `typecheck`, `lint`, `test`, `test:run`, and `verify`.

- [ ] **Step 1: Write the failing CLI version test**

```ts
import { execa } from "execa";
import { describe, expect, it } from "vitest";

describe("three-aimigos CLI", () => {
  it("prints the package version", async () => {
    const result = await execa("node", ["dist/cli.js", "--version"]);
    expect(result.stdout).toBe("0.1.0-alpha.0");
  });
});
```

- [ ] **Step 2: Create the package manifest and tool configuration**

```json
{
  "name": "the-three-aimigos",
  "version": "0.1.0-alpha.0",
  "description": "A multi-provider AI orchestration plugin for IDE terminals.",
  "type": "module",
  "license": "MIT",
  "repository": "github:iambigd60/The-Three-AImigos",
  "homepage": "https://github.com/iambigd60/The-Three-AImigos#readme",
  "bugs": "https://github.com/iambigd60/The-Three-AImigos/issues",
  "bin": { "three-aimigos": "dist/cli.js" },
  "files": ["dist", "skills", ".codex-plugin", ".claude-plugin", "gemini-extension.json", "README.md", "LICENSE"],
  "engines": { "node": ">=22" },
  "scripts": {
    "build": "tsup",
    "typecheck": "tsc --noEmit",
    "lint": "eslint .",
    "test": "vitest",
    "test:run": "vitest run",
    "verify": "npm run typecheck && npm run lint && npm run build && npm run test:run"
  },
  "dependencies": {
    "@inquirer/prompts": "^8.5.2",
    "commander": "^15.0.0",
    "execa": "^10.0.1",
    "zod": "^4.4.3"
  },
  "devDependencies": {
    "@eslint/js": "^10.0.1",
    "@types/node": "^22.20.1",
    "eslint": "^10.8.1",
    "tsup": "^8.5.1",
    "typescript": "^6.0.3",
    "typescript-eslint": "^8.67.0",
    "vitest": "^4.1.10"
  }
}
```

Use strict ESM compilation with `target: "ES2023"`, `module: "NodeNext"`, `moduleResolution: "NodeNext"`, `resolveJsonModule: true`, `noUncheckedIndexedAccess: true`, and `exactOptionalPropertyTypes: true`. Configure tsup with entry `src/cli.ts`, ESM output, Node 22 target, source maps, and a preserved Node shebang. Configure ESLint with `@eslint/js` recommended rules plus `typescript-eslint` strict type-checked rules.

- [ ] **Step 3: Implement the minimal executable**

```ts
#!/usr/bin/env node
import { Command } from "commander";
import packageJson from "../package.json" with { type: "json" };

const program = new Command()
  .name("three-aimigos")
  .description("Configure and run The Three AImigos")
  .version(packageJson.version);

await program.parseAsync(process.argv);
```

- [ ] **Step 4: Install dependencies and verify the foundation**

Run: `npm install && npm run build && npm run test:run && npm run typecheck && npm run lint`

Expected: every command exits `0`; the CLI test reports `0.1.0-alpha.0`.

- [ ] **Step 5: Connect the empty GitHub repository without changing visibility**

Run:

```powershell
git branch -M main
git remote add origin https://github.com/iambigd60/The-Three-AImigos.git
git remote -v
```

Expected: `origin` points to `https://github.com/iambigd60/The-Three-AImigos.git` for fetch and push.

- [ ] **Step 6: Commit and push the foundation**

```powershell
git add package.json package-lock.json tsconfig.json tsup.config.ts vitest.config.ts eslint.config.js .gitignore src/cli.ts tests/integration/cli-version.test.ts docs
git commit -m "chore: initialize Three AImigos package"
git push -u origin main
```

## Task 2: Configuration Schema and Safe Storage

**Files:**
- Create: `src/config/schema.ts`
- Create: `src/config/paths.ts`
- Create: `src/config/store.ts`
- Create: `tests/unit/config-store.test.ts`
- Modify: `.gitignore`

**Interfaces:**
- Produces `ProjectConfig`, `MachineState`, `loadProjectConfig(root)`, `saveProjectConfig(root, config)`, and `saveMachineState(root, state)`.
- Configuration path is `.three-aimigos/config.json`; ignored state paths are `.three-aimigos/state.json` and `.three-aimigos/runs/`.

- [ ] **Step 1: Write failing schema and persistence tests**

```ts
it("rejects a same-provider Auditor under the default policy", () => {
  expect(() => ProjectConfigSchema.parse({
    schemaVersion: 1,
    profile: "standard",
    roles: {
      architect: { provider: "openai", model: "gpt-a", availability: "verified" },
      auditor: { provider: "openai", model: "gpt-b", availability: "verified" },
      visionary: { provider: "google-gemini", model: "gemini-a", availability: "verified" }
    },
    requireCrossProviderAuditor: true,
    maxAuditRounds: 2,
    retention: "summary",
    allowFullCouncil: true
  })).toThrow(/different provider/i);
});

it("writes project config atomically without secrets", async () => {
  await saveProjectConfig(root, validConfig);
  expect(await loadProjectConfig(root)).toEqual(validConfig);
  expect(await readFile(configPath(root), "utf8")).not.toMatch(/api.?key|token|cookie/i);
});
```

- [ ] **Step 2: Implement exact schemas**

```ts
export const ProviderIdSchema = z.enum([
  "anthropic", "openai", "google-antigravity", "google-gemini", "xai"
]);
export const RoleIdSchema = z.enum(["architect", "auditor", "visionary"]);
export const RoleAssignmentSchema = z.object({
  provider: ProviderIdSchema,
  model: z.string().min(1),
  availability: z.enum(["verified", "known"])
});
export const ProjectConfigSchema = z.object({
  schemaVersion: z.literal(1),
  profile: z.enum(["focused", "standard", "full-council"]),
  roles: z.object({
    architect: RoleAssignmentSchema,
    auditor: RoleAssignmentSchema,
    visionary: RoleAssignmentSchema
  }),
  requireCrossProviderAuditor: z.boolean().default(true),
  maxAuditRounds: z.number().int().min(0).max(2).default(2),
  retention: z.enum(["none", "summary", "full"]).default("summary"),
  allowFullCouncil: z.boolean().default(true)
}).superRefine((config, context) => {
  if (config.requireCrossProviderAuditor &&
      config.roles.architect.provider === config.roles.auditor.provider) {
    context.addIssue({ code: "custom", path: ["roles", "auditor"], message: "Auditor must use a different provider" });
  }
});
```

- [ ] **Step 3: Implement atomic stores and path helpers**

Use `mkdir`, write a same-directory temporary file with mode `0o600`, then `rename` it over the target. Parse every read through its Zod schema and refuse unknown future schema versions.

- [ ] **Step 4: Add generated-state ignores**

```gitignore
node_modules/
dist/
coverage/
.three-aimigos/state.json
.three-aimigos/runs/
*.tmp
```

- [ ] **Step 5: Run and commit**

Run: `npm run test:run -- tests/unit/config-store.test.ts && npm run typecheck`

Commit: `git commit -am "feat: add safe project configuration"` after staging new files.

## Task 3: Process Boundary and Redaction

**Files:**
- Create: `src/runtime/process-runner.ts`
- Create: `src/runtime/redact.ts`
- Create: `tests/unit/process-runner.test.ts`
- Create: `tests/unit/redact.test.ts`
- Create: `tests/fixtures/bin/echo-args.mjs`

**Interfaces:**
- Produces `runProcess(request: ProcessRequest): Promise<ProcessResult>`.
- Produces `redactSensitiveText(value: string): string`.

- [ ] **Step 1: Write failing boundary tests**

```ts
it("passes hostile text as one argument without shell expansion", async () => {
  const result = await runProcess({
    command: process.execPath,
    args: [fixture("echo-args.mjs"), "$(whoami); & echo injected"],
    cwd: root,
    timeoutMs: 2_000
  });
  expect(JSON.parse(result.stdout)).toEqual(["$(whoami); & echo injected"]);
});

it("redacts authorization and provider keys", () => {
  expect(redactSensitiveText("Authorization: Bearer secret-value\nOPENAI_API_KEY=sk-secret"))
    .toBe("Authorization: [REDACTED]\nOPENAI_API_KEY=[REDACTED]");
});
```

- [ ] **Step 2: Implement shell-free execution**

```ts
export interface ProcessRequest {
  command: string;
  args: readonly string[];
  cwd: string;
  input?: string;
  timeoutMs: number;
  env?: Readonly<Record<string, string>>;
}

export async function runProcess(request: ProcessRequest): Promise<ProcessResult> {
  const result = await execa(request.command, [...request.args], {
    cwd: request.cwd,
    input: request.input,
    timeout: request.timeoutMs,
    reject: false,
    shell: false,
    env: request.env
  });
  return {
    exitCode: result.exitCode ?? 1,
    stdout: redactSensitiveText(result.stdout),
    stderr: redactSensitiveText(result.stderr),
    timedOut: result.timedOut
  };
}
```

- [ ] **Step 3: Implement deterministic redaction**

Cover bearer authorization, common `*_API_KEY`, `*_TOKEN`, cookie headers, connection strings with passwords, and the account fields emitted by provider status commands. Never log the inherited environment.

- [ ] **Step 4: Run and commit**

Run: `npm run test:run -- tests/unit/process-runner.test.ts tests/unit/redact.test.ts`

Commit: `git commit -m "feat: secure provider process execution"`.

## Task 4: Provider Contract and Fixture Harness

**Files:**
- Create: `src/providers/types.ts`
- Create: `src/providers/registry.ts`
- Create: `tests/fixtures/bin/provider-fixture.mjs`
- Create: `tests/unit/provider-contract.test.ts`

**Interfaces:**
- Produces the contract every provider adapter must satisfy.
- Produces an injectable provider registry that later adapter tasks populate.

- [ ] **Step 1: Write a failing adapter contract test**

```ts
export function providerContract(create: () => ProviderAdapter) {
  it("reports detection, discovery, validation, and invocation in normalized shapes", async () => {
    const adapter = create();
    expect(await adapter.detect(context)).toMatchObject({ provider: adapter.id });
    expect(await adapter.discoverModels(context)).toEqual(expect.any(Array));
    expect(await adapter.validateModel("fixture-model", { allowBillableProbe: false, context }))
      .toMatchObject({ modelId: "fixture-model" });
  });
}
```

- [ ] **Step 2: Define exact provider interfaces**

```ts
export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly displayName: string;
  detect(context: ProviderContext): Promise<ProviderStatus>;
  discoverModels(context: ProviderContext): Promise<ModelDescriptor[]>;
  validateModel(modelId: string, options: ValidationOptions): Promise<ModelAccess>;
  invoke(request: ProviderInvocation): Promise<ProviderInvocationResult>;
}

export interface ProviderInvocation {
  role: RoleId;
  modelId: string;
  cwd: string;
  prompt: string;
  timeoutMs: number;
  readOnly: boolean;
  environment?: Readonly<Record<string, string>>;
  cancelSignal?: AbortSignal;
}
```

- [ ] **Step 3: Implement the registry**

`createProviderRegistry(adapters: readonly ProviderAdapter[])` indexes supplied adapters by ID and rejects duplicates, while `requiredProviderGroups()` treats the two Google backends as one required Google choice. Task 6 adds the complete default registry after all concrete adapters exist.

- [ ] **Step 4: Run and commit**

Run: `npm run test:run -- tests/unit/provider-contract.test.ts && npm run typecheck`

Commit: `git commit -m "feat: define provider adapter contract"`.

## Task 5: Anthropic and OpenAI Adapters

**Files:**
- Create: `src/providers/anthropic.ts`
- Create: `src/providers/openai.ts`
- Create: `tests/unit/anthropic-adapter.test.ts`
- Create: `tests/unit/openai-adapter.test.ts`

**Interfaces:**
- Anthropic detection uses `claude --version`; safe auth check uses `claude auth status`.
- OpenAI detection uses `codex --version`; safe auth check uses `codex login status`.
- Invocation uses structured output and explicit model arguments.

- [ ] **Step 1: Write failing fixture-backed tests**

```ts
it("never exposes Anthropic account fields from auth status", async () => {
  const status = await adapter.detect(fixtureContext("anthropic-auth.json"));
  expect(JSON.stringify(status)).not.toMatch(/email|orgId|token/i);
  expect(status.auth).toBe("authenticated");
});

it("invokes Codex in read-only mode for the Auditor", async () => {
  await adapter.invoke(auditorRequest);
  expect(processRunner.lastRequest?.args).toContain("read-only");
  expect(processRunner.lastRequest?.args).toContain(auditorRequest.modelId);
});
```

- [ ] **Step 2: Implement Anthropic invocation**

Use `claude --print --model <id> --output-format json --permission-mode plan --tools ""` for Auditor requests so the model receives supplied evidence but no tools. Architect requests use the provider's normal permission boundary and never include a fallback model.

- [ ] **Step 3: Implement OpenAI invocation**

Use `codex exec --model <id> --sandbox read-only --json -` for Auditor requests and a workspace-write sandbox for Architect requests. Pass the role prompt on standard input and never add a fallback model.

- [ ] **Step 4: Run and commit**

Run: `npm run test:run -- tests/unit/anthropic-adapter.test.ts tests/unit/openai-adapter.test.ts`

Commit: `git commit -m "feat: add Anthropic and OpenAI adapters"`.

## Task 6: Google Dual-Backend and Optional xAI Adapters

**Files:**
- Create: `src/providers/google-antigravity.ts`
- Create: `src/providers/google-gemini.ts`
- Create: `src/providers/xai.ts`
- Create: `tests/unit/google-adapters.test.ts`
- Create: `tests/unit/xai-adapter.test.ts`
- Modify: `src/providers/registry.ts`

**Interfaces:**
- Google is healthy when one explicitly selected backend is installed and authenticated.
- xAI absence reports `optional-unavailable` and never blocks initialization.
- `createDefaultProviderRegistry()` returns Anthropic, OpenAI, both Google backends, and optional xAI after every concrete adapter exists.

- [ ] **Step 1: Write failing backend-selection tests**

```ts
it("does not silently replace the configured Google backend", async () => {
  const result = await detectConfiguredGoogleBackend("google-antigravity", contextWithOnlyGemini);
  expect(result.health).toBe("unavailable");
  expect(result.recovery).toContain("reconfigure-google-backend");
});

it("does not fail required-provider health when Grok is absent", async () => {
  expect(await requiredProvidersHealthy(registryWithoutXai)).toBe(true);
});
```

- [ ] **Step 2: Implement Gemini CLI and Antigravity CLI separately**

`google-gemini.ts` uses `gemini --version`, explicit `--model`, non-interactive prompt input, and JSON output. `google-antigravity.ts` uses only commands confirmed by `agy --help`; if the installed version lacks a stable non-interactive invocation, detection succeeds but invocation returns a structured `unsupported-command-surface` recovery state rather than guessing.

- [ ] **Step 3: Implement xAI**

Use `grok --version`, `grok models`, and explicit `--model` invocation only when exposed by the installed CLI. Parse model listing into normalized descriptors and mark aliases as aliases.

- [ ] **Step 4: Run and commit**

Run: `npm run test:run -- tests/unit/google-adapters.test.ts tests/unit/xai-adapter.test.ts`

Commit: `git commit -m "feat: add Google and xAI adapters"`.

## Task 7: Verified Model Catalog and Recommendations

**Files:**
- Create: `src/catalog/types.ts`
- Create: `src/catalog/official-models.ts`
- Create: `src/catalog/catalog.ts`
- Create: `src/catalog/recommend.ts`
- Create: `tests/unit/catalog.test.ts`
- Create: `tests/unit/recommend.test.ts`

**Interfaces:**
- Produces `refreshCatalog(context): Promise<ModelCatalog>`.
- Produces `recommendModels(role, catalog): RankedModel[]` with machine-readable reasons.

- [ ] **Step 1: Write failing catalog-integrity tests**

```ts
it("never promotes documented access to verified access", async () => {
  const catalog = await refreshCatalog(contextWithoutProbe);
  expect(catalog.get("documented-model")?.availability).toBe("known");
});

it("contains no unverified marketing-derived Gemini 3.5 identifier", () => {
  expect(officialModels.map((model) => model.id)).not.toContain("gemini-3.5-pro");
});

it("ranks a different-provider Auditor ahead of same-provider choices", () => {
  expect(recommendModels("auditor", catalog, { architectProvider: "openai" })[0].provider)
    .not.toBe("openai");
});
```

- [ ] **Step 2: Implement source precedence and lifecycle states**

Merge account-aware discovery, installed CLI metadata, official package metadata, and user-approved probes in that order. Preserve the source and observation time on every model. States are exactly `verified`, `known`, `unavailable`, and `deprecated`.

- [ ] **Step 3: Implement explainable role scores**

Score only declared capabilities: agentic coding, reasoning, structured output, multimodal input, context category, stability, speed, and cost category. Return reason strings such as `"strong agentic coding"`, `"cross-provider independence"`, and `"video input supported"`.

- [ ] **Step 4: Run and commit**

Run: `npm run test:run -- tests/unit/catalog.test.ts tests/unit/recommend.test.ts`

Commit: `git commit -m "feat: add verified model catalog"`.

## Task 8: Doctor, Status, and Model Commands

**Files:**
- Create: `src/application/doctor.ts`
- Create: `src/application/status.ts`
- Create: `src/application/models.ts`
- Create: `src/ui/presenter.ts`
- Create: `tests/integration/doctor.test.ts`
- Create: `tests/integration/status.test.ts`
- Modify: `src/cli.ts`

**Interfaces:**
- `doctor` returns exit `0` when required provider groups and configuration are healthy, exit `1` for repairable problems, and exit `2` for unsafe or invalid state.
- `status --json` and `doctor --json` emit stable machine-readable schemas without credentials.

- [ ] **Step 1: Write failing command tests**

```ts
it("reports required, optional, and selected Google providers separately", async () => {
  const report = await runCliJson(["doctor"], fixtureEnvironment);
  expect(report.providers.google.selectedBackend).toBe("google-gemini");
  expect(report.providers.xai.required).toBe(false);
});
```

- [ ] **Step 2: Implement application services and presentation**

Use one report object for both text and JSON output. Text output uses concise status labels and a recovery command; JSON contains no ANSI codes or secret-bearing raw provider output.

- [ ] **Step 3: Register commands**

```ts
program.command("doctor").option("--json").action(runDoctorCommand);
program.command("status").option("--json").action(runStatusCommand);
program.command("models").command("refresh").option("--allow-probe").action(runModelsRefreshCommand);
```

- [ ] **Step 4: Run and commit**

Run: `npm run test:run -- tests/integration/doctor.test.ts tests/integration/status.test.ts`

Commit: `git commit -m "feat: add doctor and status commands"`.

## Task 9: Interactive Initialization and Reconfiguration

**Files:**
- Create: `src/ui/wizard.ts`
- Create: `src/application/init.ts`
- Create: `src/application/configure.ts`
- Create: `tests/integration/init-wizard.test.ts`
- Create: `tests/integration/configure.test.ts`
- Modify: `src/cli.ts`

**Interfaces:**
- `init` creates valid project configuration only after confirmation.
- `configure` changes selected fields while preserving unrelated policy.
- Prompt input is injected behind a `WizardIO` interface for deterministic tests.

- [ ] **Step 1: Write failing wizard tests**

```ts
it("shows recommended models first and all compatible models on request", async () => {
  const io = scriptedWizard(["show-all", "claude-opus", "gpt-auditor", "gemini-vision", "standard", "confirm"]);
  await runInit({ root, io, catalog });
  expect(io.seenChoices("architect")[0].recommended).toBe(true);
  expect(await loadProjectConfig(root)).toMatchObject({ profile: "standard" });
});

it("asks before a potentially billable access probe", async () => {
  const io = scriptedWizard(["known-model", "decline-probe"]);
  await expect(runInit({ root, io, catalog })).rejects.toThrow(/not verified/i);
});
```

- [ ] **Step 2: Implement the ten-step wizard**

Implement environment detection, provider health, refresh, three role selections, profile selection, cost/access disclosure, confirmation, atomic save, and non-generative validation. No configuration file exists after cancellation or failed validation.

- [ ] **Step 3: Register commands**

```ts
program.command("init").action(runInitCommand);
program.command("configure").action(runConfigureCommand);
```

- [ ] **Step 4: Run and commit**

Run: `npm run test:run -- tests/integration/init-wizard.test.ts tests/integration/configure.test.ts`

Commit: `git commit -m "feat: add project setup wizard"`.

## Task 10: Role Contracts and Workflow Orchestration

**Files:**
- Create: `src/orchestration/contracts.ts`
- Create: `src/orchestration/context.ts`
- Create: `src/orchestration/profiles.ts`
- Create: `src/orchestration/orchestrator.ts`
- Create: `src/application/start.ts`
- Create: `tests/unit/context.test.ts`
- Create: `tests/integration/orchestrator.test.ts`
- Modify: `src/cli.ts`

**Interfaces:**
- Produces `runWorkflow(request, dependencies): Promise<WorkflowResult>`.
- Normalized role responses always include recommendation/result, evidence, assumptions, risks, confidence, next action, files, and verification.
- Auditor verdict is one of `APPROVED`, `CHANGES_REQUIRED`, or `BLOCKED`.

- [ ] **Step 1: Write failing orchestration tests**

```ts
it("limits Architect-Auditor correction to two rounds", async () => {
  const result = await runWorkflow(request, adaptersThatNeverApprove);
  expect(result.auditRounds).toBe(2);
  expect(result.state).toBe("user-decision-required");
});

it("runs Full Council analysis concurrently but serializes writes", async () => {
  const trace = await runWorkflow(fullCouncilRequest, tracingAdapters);
  expect(trace.concurrentAnalysisRoles.sort()).toEqual(["architect", "auditor", "visionary"]);
  expect(trace.overlappingWriteOperations).toBe(0);
});
```

- [ ] **Step 2: Implement role request and response schemas**

Use Zod discriminated unions for role and verdict. Reject malformed provider output with a recoverable `malformed-response` result instead of guessing fields.

- [ ] **Step 3: Implement context minimization and path scope**

Resolve every allowed path under the project root with `path.relative`; reject absolute escapes and `..` traversal. Build role context from an explicit manifest and disclose whole-repository context before dispatch.

- [ ] **Step 4: Implement Focused, Standard, and Full Council**

Standard routes the Architect first, adds the Visionary only for declared capability needs, and requires the Auditor for material deliverables. Full Council uses the same question and contract for all roles and presents evidence-based disagreement.

- [ ] **Step 5: Register `start` and commit**

Run: `npm run test:run -- tests/unit/context.test.ts tests/integration/orchestrator.test.ts`

Commit: `git commit -m "feat: orchestrate Three AImigos workflows"`.

## Task 11: Privacy-Preserving Run Records

**Files:**
- Create: `src/runtime/run-recorder.ts`
- Create: `tests/unit/run-recorder.test.ts`
- Modify: `src/orchestration/orchestrator.ts`

**Interfaces:**
- Produces `recordRunSummary(root, summary)` and opt-in `recordFullRun(root, record)`.

- [ ] **Step 1: Write failing retention tests**

```ts
it("summary retention omits prompts, responses, and file contents", async () => {
  await recordRunSummary(root, sensitiveRun);
  const stored = await readOnlyRunRecord(root);
  expect(stored).not.toHaveProperty("prompt");
  expect(stored).not.toHaveProperty("response");
  expect(JSON.stringify(stored)).not.toContain("secret source text");
});
```

- [ ] **Step 2: Implement record schemas and atomic writes**

Summary fields are run ID, timestamps, profile, role, provider, model, availability, file paths, verdict, state, and sanitized error category. Full records require `retention: "full"` and an explicit confirmation captured for the run.

- [ ] **Step 3: Run and commit**

Run: `npm run test:run -- tests/unit/run-recorder.test.ts tests/unit/redact.test.ts`

Commit: `git commit -m "feat: record private workflow summaries"`.

## Task 12: Installer and Uninstaller

**Files:**
- Create: `src/application/install.ts`
- Create: `src/application/uninstall.ts`
- Create: `tests/integration/install.test.ts`
- Create: `tests/integration/uninstall.test.ts`
- Modify: `src/cli.ts`

**Interfaces:**
- `three-aimigos install --host codex|claude|gemini|all` installs only package-owned integration files.
- `uninstall` removes package-owned integration files and preserves project configuration unless `--remove-project-config` is explicitly supplied.

- [ ] **Step 1: Write failing isolated-home tests**

```ts
it("installs the same skill content for every selected host", async () => {
  await runInstall({ home: fakeHome, hosts: ["codex", "claude", "gemini"] });
  const copies = await readInstalledSkillCopies(fakeHome);
  expect(new Set(copies).size).toBe(1);
});

it("uninstall preserves project configuration by default", async () => {
  await runUninstall({ home: fakeHome, projectRoot: root, removeProjectConfig: false });
  expect(await pathExists(configPath(root))).toBe(true);
});
```

- [ ] **Step 2: Implement owned-file installation**

Copy from the packaged canonical skill, write an ownership receipt with package version and hashes, refuse to overwrite an unowned same-name skill, and use host paths derived from the user's actual home directory. Never modify provider credentials or unrelated marketplace entries.

- [ ] **Step 3: Implement safe uninstall**

Remove only files matching the ownership receipt. Report modified files and leave them in place for manual review. Add `--dry-run` to both install and uninstall.

- [ ] **Step 4: Run and commit**

Run: `npm run test:run -- tests/integration/install.test.ts tests/integration/uninstall.test.ts`

Commit: `git commit -m "feat: install shared host integration"`.

## Task 13: Agent Skill Baseline, Implementation, and Forward Tests

**Files:**
- Create: `evals/cases/unconfigured-project.md`
- Create: `evals/cases/inaccessible-model.md`
- Create: `evals/cases/same-provider-audit.md`
- Create: `evals/cases/multimodal-visionary.md`
- Create: `evals/cases/material-change-audit.md`
- Create: `evals/cases/bounded-failure.md`
- Create: `evals/baseline/results.md`
- Create: `skills/the-three-aimigos/SKILL.md`
- Create: `skills/the-three-aimigos/references/routing-policy.md`
- Create: `skills/the-three-aimigos/references/response-contracts.md`
- Create: `tests/unit/skill-package.test.ts`

**Interfaces:**
- The skill invokes `three-aimigos init` for an unconfigured project and `three-aimigos start` for configured work.
- The skill never embeds provider credentials, model catalogs, or duplicate orchestration logic.

- [ ] **Step 1: Run six scenarios without the skill and record exact failures**

Each case contains a concrete user request, project state, expected decision points, and prohibited outcomes. Run fresh-context samples without the plugin and record the observed output verbatim in `evals/baseline/results.md`.

- [ ] **Step 2: Write failing static package tests**

```ts
it("has valid discoverable frontmatter and no legacy branding", async () => {
  const skill = await readFile("skills/the-three-aimigos/SKILL.md", "utf8");
  expect(skill).toMatch(/^---\nname: the-three-aimigos\ndescription: Use when /);
  expect(skill).not.toMatch(/three[- ]brain|Lead Developer|Governor|Creative/i);
});
```

- [ ] **Step 3: Write the minimal shared skill from observed failures**

The body defines the activation boundary, first-use bootstrap, profile selection, role contracts, CLI delegation, visible provider/context disclosure, no-silent-fallback rule, bounded-stop behavior, and result presentation. Keep heavy response and routing details in the two one-level references.

- [ ] **Step 4: Validate and forward-test**

Run:

```powershell
python C:\Users\iambi\.codex\skills\.system\skill-creator\scripts\quick_validate.py skills\the-three-aimigos
npm run test:run -- tests/unit/skill-package.test.ts
```

Then run the same six fresh-context scenarios with the skill. Add only rules justified by observed failures and repeat until every case passes.

- [ ] **Step 5: Commit**

Commit: `git commit -m "feat: add Three AImigos agent skill"`.

## Task 14: Codex, Claude, and Gemini Plugin Packaging

**Files:**
- Create: `.codex-plugin/plugin.json`
- Create: `.claude-plugin/plugin.json`
- Create: `.claude-plugin/marketplace.json`
- Create: `gemini-extension.json`
- Create: `tests/unit/plugin-manifests.test.ts`

**Interfaces:**
- All manifests identify version `0.1.0-alpha.0` and load `skills/the-three-aimigos/SKILL.md`.
- None declares an MCP server, app, hook, agent, credential, or setting that does not exist.

- [ ] **Step 1: Write failing manifest consistency tests**

```ts
it("keeps names and versions aligned across host manifests", async () => {
  const manifests = await loadHostManifests();
  expect(new Set(manifests.map((item) => item.name))).toEqual(new Set(["the-three-aimigos"]));
  expect(new Set(manifests.map((item) => item.version))).toEqual(new Set(["0.1.0-alpha.0"]));
});
```

- [ ] **Step 2: Create minimal valid manifests**

Codex and Claude manifests contain name, version, description, repository, MIT license, author name, and skill path only. Gemini's manifest contains name, version, and description and relies on its standard `skills/` discovery.

- [ ] **Step 3: Create the Claude marketplace entry**

Use marketplace name `the-three-aimigos` and a GitHub source pointing to `iambigd60/The-Three-AImigos`. Keep the plugin at repository root so Gemini can install the same repository URL.

- [ ] **Step 4: Run host validators**

Run:

```powershell
claude plugin validate .
gemini extensions validate .
python C:\Users\iambi\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py .
npm run test:run -- tests/unit/plugin-manifests.test.ts
```

Expected: all validators exit `0` with no missing component or unsupported-field errors.

- [ ] **Step 5: Commit**

Commit: `git commit -m "feat: package multi-host plugin"`.

## Task 15: Complete Public Documentation

**Files:**
- Create: `README.md`
- Create: `docs/installation.md`
- Create: `docs/usage.md`
- Create: `docs/roles.md`
- Create: `docs/model-catalog.md`
- Create: `docs/security.md`
- Create: `docs/troubleshooting.md`
- Create: `CONTRIBUTING.md`
- Create: `SECURITY.md`
- Create: `CHANGELOG.md`
- Create: `LICENSE`
- Create: `tests/unit/documentation.test.ts`

**Interfaces:**
- A new user can install the CLI and one host integration, run `doctor`, initialize a project, and start a Standard workflow using only the repository documentation.

- [ ] **Step 1: Write failing documentation-contract tests**

```ts
it("documents every public command and host installation path", async () => {
  const docs = await readPublicDocs();
  for (const command of ["install", "init", "configure", "doctor", "models refresh", "start", "status", "uninstall"]) {
    expect(docs).toContain(`three-aimigos ${command}`);
  }
  for (const host of ["Codex", "Claude Code", "Gemini CLI"]) expect(docs).toContain(host);
});
```

- [ ] **Step 2: Write README and installation guide**

README order: what it does, why three roles help, how the plugin/skill/CLI fit together, prerequisites, five-minute quick start, workflow example, privacy/cost summary, documentation links, provider non-affiliation, license.

`docs/installation.md` includes exact Windows PowerShell and macOS/Linux commands, Node/Git checks, provider-owned install/auth steps, Google Antigravity-versus-Gemini choice, optional Grok, CLI install, host plugin installation, `doctor`, updates, uninstall, and expected successful output. Commands must be verified against currently installed help or official provider documentation immediately before writing.

- [ ] **Step 3: Write operational and policy documentation**

Document profiles, roles, catalog states, context disclosure, records, redaction, correction limits, errors, repair commands, contribution tests, private vulnerability reporting, and the MIT license. Do not call any provider free or imply provider sponsorship.

- [ ] **Step 4: Verify package links and install instructions**

Run: `npm pack --dry-run && npm run test:run -- tests/unit/documentation.test.ts`

Manually execute every non-billable install/status/validation command in a clean temporary home on Windows. Cross-platform instructions are exercised in CI in Task 16.

- [ ] **Step 5: Commit**

Commit: `git commit -m "docs: add complete installation and usage guides"`.

## Task 16: Cross-Platform CI and Release Automation

**Files:**
- Create: `.github/workflows/ci.yml`
- Create: `.github/workflows/release.yml`
- Modify: `package.json`
- Create: `tests/integration/package-install.test.ts`

**Interfaces:**
- CI runs on Windows, macOS, and Ubuntu with Node 22.
- Release workflow runs only from an explicit version tag and requires npm trusted publishing or a repository secret configured outside source control.

- [ ] **Step 1: Write a failing packed-install test**

```ts
it("runs doctor after installation from the packed tarball", async () => {
  const result = await installPackedCliIntoTemporaryPrefix();
  expect(result.version).toBe("0.1.0-alpha.0");
  expect(result.doctorJson).toHaveProperty("runtime.node");
});
```

- [ ] **Step 2: Add CI matrix**

CI checks checkout, Node 22 setup, `npm ci`, `npm run verify`, `npm pack --dry-run`, plugin validators available on that runner, and the packed-install test. Provider calls remain fixture-backed and never use secrets.

- [ ] **Step 3: Add guarded release workflow**

The release workflow checks that the Git tag equals the package and manifest version, reruns verification, builds and packs, publishes with provenance, and creates a GitHub release. It must fail before publishing when npm identity or trusted publishing is unavailable.

- [ ] **Step 4: Run and commit**

Run: `npm run verify && npm pack --dry-run`

Commit: `git commit -m "ci: verify and release Three AImigos"`.

## Task 17: Live Smoke, Public Repository, and Prerelease

**Files:**
- Modify only defects or documentation proven by the release-gate run
- Update: `CHANGELOG.md`

**Interfaces:**
- Produces a public GitHub repository, green CI, and `0.1.0-alpha.0` prerelease only after every gate passes.

- [ ] **Step 1: Run the complete local release gate**

Run:

```powershell
npm run verify
npm pack --dry-run
three-aimigos doctor --json
claude plugin validate .
gemini extensions validate .
python C:\Users\iambi\.codex\skills\.system\plugin-creator\scripts\validate_plugin.py .
```

Expected: all commands exit `0`; any provider unavailable on the current machine is reported accurately and no credentials appear in output.

- [ ] **Step 2: Perform opt-in live provider smoke tests**

Before any billable probe, show the provider, model, number of calls, and context sent. With approval, run one harmless role response per configured provider, one Standard workflow, one read-only Auditor attempt, and one bounded failure. Record only sanitized summaries.

- [ ] **Step 3: Verify GitHub state while still private**

Run:

```powershell
git status --short
git push origin main
gh run list --repo iambigd60/The-Three-AImigos --limit 5
gh repo view iambigd60/The-Three-AImigos --json visibility,defaultBranchRef,url
```

Expected: clean worktree, pushed `main`, green required workflow, and repository still `PRIVATE` before the final visibility change.

- [ ] **Step 4: Set accurate repository metadata**

Run:

```powershell
gh repo edit iambigd60/The-Three-AImigos --description "A multi-provider AI orchestration plugin for IDE terminals."
gh repo edit iambigd60/The-Three-AImigos --add-topic ai-agents --add-topic agent-skills --add-topic codex --add-topic claude-code --add-topic gemini-cli
```

- [ ] **Step 5: Make the repository public after gates pass**

Run:

```powershell
gh repo edit iambigd60/The-Three-AImigos --visibility public --accept-visibility-change-consequences
gh repo view iambigd60/The-Three-AImigos --json visibility,url
```

Expected: visibility is `PUBLIC` and the URL is `https://github.com/iambigd60/The-Three-AImigos`.

- [ ] **Step 6: Publish the prerelease only after npm preflight succeeds**

Run:

```powershell
npm whoami
npm view the-three-aimigos version
npm publish --tag next --provenance
```

Expected: `npm whoami` identifies the intended publisher; the package name is available or owned by that publisher; publish returns version `0.1.0-alpha.0`. If either preflight fails, do not publish and report the exact account or package-name blocker.

- [ ] **Step 7: Verify public installation from a clean temporary prefix**

Install `the-three-aimigos@next`, run `three-aimigos --version`, `three-aimigos doctor`, and `three-aimigos install --dry-run --host all`. Verify the GitHub README renders and every public documentation link resolves.

- [ ] **Step 8: Commit final evidence and tag**

```powershell
git add CHANGELOG.md
git commit -m "chore: record v0.1.0 alpha verification"
git tag v0.1.0-alpha.0
git push origin main --tags
```

## Plan Self-Review Checklist

- Every approved design section maps to at least one task.
- Every provider has an adapter and fixture-backed contract test.
- The Google dual-backend decision is explicit and never silently substituted.
- Model availability cannot become `verified` from documentation alone.
- The Auditor's read-only and cross-provider defaults have tests.
- Context, paths, retries, records, credentials, and costs have explicit boundaries.
- The skill has baseline failures before implementation and forward tests afterward.
- Codex, Claude, and Gemini consume one canonical skill.
- Complete installation and operational documentation is a release gate.
- The GitHub repository remains private until verification passes.
- npm publication stops on identity or package ownership failure.
- No task contains an unspecified implementation placeholder.
