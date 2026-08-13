import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { createProviderRegistry, requiredProviderGroups } from "../../src/providers/registry.js";
import { recoveryStates } from "../../src/providers/types.js";
import type {
  ModelAccess,
  ModelDescriptor,
  ProviderAdapter,
  ProviderContext,
  ProviderInvocation,
  ProviderInvocationResult,
  ProviderProcessRunner,
  ProviderStatus
} from "../../src/providers/types.js";
import { runProcess, type ProcessRequest } from "../../src/runtime/process-runner.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = resolve(root, "tests/fixtures/bin/provider-fixture.mjs");
const fixtureModel: ModelDescriptor = {
  provider: "anthropic",
  id: "fixture-model",
  displayName: "Fixture model",
  availability: "verified",
  capabilities: ["reasoning"]
};

const context: ProviderContext = {
  cwd: root,
  runProcess
};

function fixtureAdapter(id: "anthropic" | "openai" = "anthropic", invokeProcess: ProviderProcessRunner = runProcess): ProviderAdapter {
  return {
    id,
    displayName: "Fixture provider",
    async detect(providerContext: ProviderContext): Promise<ProviderStatus> {
      const result = await providerContext.runProcess({
        command: process.execPath,
        args: [fixture, "auth"],
        cwd: providerContext.cwd,
        timeoutMs: 2_000,
        env: { PROVIDER_FIXTURE_AUTH: "authenticated" }
      });
      return { provider: id, installed: result.exitCode === 0, auth: "authenticated", recovery: [] };
    },
    async discoverModels(providerContext: ProviderContext): Promise<ModelDescriptor[]> {
      const result = await providerContext.runProcess({
        command: process.execPath,
        args: [fixture, "models"],
        cwd: providerContext.cwd,
        timeoutMs: 2_000,
        env: { PROVIDER_FIXTURE_PROVIDER: id }
      });
      return JSON.parse(result.stdout) as ModelDescriptor[];
    },
    async validateModel(modelId: string, options): Promise<ModelAccess> {
      const result = await options.context.runProcess({
        command: process.execPath,
        args: [fixture, "validate", modelId],
        cwd: options.context.cwd,
        timeoutMs: 2_000,
        env: { PROVIDER_FIXTURE_ALLOW_BILLABLE_PROBE: String(options.allowBillableProbe) }
      });
      return JSON.parse(result.stdout) as ModelAccess;
    },
    async invoke(request: ProviderInvocation): Promise<ProviderInvocationResult> {
      const result = await invokeProcess({
        command: process.execPath,
        args: [fixture, "invoke", request.role, request.modelId],
        cwd: request.cwd,
        input: request.prompt,
        timeoutMs: request.timeoutMs,
        env: { PROVIDER_FIXTURE_READ_ONLY: String(request.readOnly) },
        ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal })
      });
      const output = JSON.parse(result.stdout) as { output: string };
      return {
        provider: id,
        role: request.role,
        modelId: request.modelId,
        state: result.exitCode === 0 ? "completed" : "failed",
        output: output.output,
        recovery: []
      };
    }
  };
}

function createCapturedProcessBoundary(): { requests: ProcessRequest[]; runProcess: ProviderProcessRunner } {
  const requests: ProcessRequest[] = [];
  return {
    requests,
    runProcess: async (request) => {
      requests.push(request);
      return runProcess(request);
    }
  };
}

export function providerContract(create: () => ProviderAdapter): void {
  it("reports detection, discovery, validation, and invocation in normalized shapes", async () => {
    const adapter = create();
    expect(await adapter.detect(context)).toMatchObject({ provider: adapter.id });
    expect(await adapter.discoverModels(context)).toEqual(expect.any(Array));
    expect(await adapter.validateModel("fixture-model", { allowBillableProbe: false, context }))
      .toMatchObject({ modelId: "fixture-model" });
    expect(await adapter.invoke({
      role: "architect",
      modelId: "fixture-model",
      cwd: root,
      prompt: "hello",
      timeoutMs: 2_000,
      readOnly: false
    })).toMatchObject({ provider: adapter.id, modelId: "fixture-model", state: "completed" });
  });
}

describe("provider adapter contract", () => {
  providerContract(() => fixtureAdapter());

  it("returns fully normalized model descriptors from the fixture", async () => {
    await expect(fixtureAdapter().discoverModels(context)).resolves.toEqual([fixtureModel]);
  });

  it("forwards disabled billable probes through the process boundary", async () => {
    const boundary = createCapturedProcessBoundary();
    const adapter = fixtureAdapter("anthropic", boundary.runProcess);
    const capturedContext: ProviderContext = { ...context, runProcess: boundary.runProcess };

    await adapter.validateModel("fixture-model", { allowBillableProbe: false, context: capturedContext });

    expect(boundary.requests).toHaveLength(1);
    expect(boundary.requests[0]).toMatchObject({
      args: [fixture, "validate", "fixture-model"],
      env: { PROVIDER_FIXTURE_ALLOW_BILLABLE_PROBE: "false" }
    });
  });

  it("forwards read-only invocation and cancellation through the injected process boundary", async () => {
    const boundary = createCapturedProcessBoundary();
    const adapter = fixtureAdapter("anthropic", boundary.runProcess);
    const controller = new AbortController();

    await adapter.invoke({
      role: "auditor",
      modelId: "fixture-model",
      cwd: root,
      prompt: "audit this",
      timeoutMs: 2_000,
      readOnly: true,
      cancelSignal: controller.signal
    });

    expect(boundary.requests).toHaveLength(1);
    expect(boundary.requests[0]).toMatchObject({
      args: [fixture, "invoke", "auditor", "fixture-model"],
      cancelSignal: controller.signal,
      env: { PROVIDER_FIXTURE_READ_ONLY: "true" }
    });
  });
});

describe("provider registry", () => {
  it("indexes adapters by ID and rejects duplicate provider IDs", () => {
    const adapter = fixtureAdapter();
    const registry = createProviderRegistry([adapter]);

    expect(registry.get("anthropic")).toBe(adapter);
    expect(registry.all()).toEqual([adapter]);
    expect(() => createProviderRegistry([adapter, fixtureAdapter()])).toThrow(/duplicate provider/i);
  });

  it("requires Anthropic, OpenAI, and either Google backend but not xAI", () => {
    expect(requiredProviderGroups()).toEqual([
      ["anthropic"],
      ["openai"],
      ["google-antigravity", "google-gemini"]
    ]);
  });

  it("includes a Google backend recovery action", () => {
    expect(recoveryStates).toContain("reconfigure-google-backend");
  });
});

describe("provider fixture", () => {
  async function runFixture(args: readonly string[], env: Readonly<Record<string, string>> = {}) {
    return runProcess({
      command: process.execPath,
      args: [fixture, ...args],
      cwd: root,
      timeoutMs: 2_000,
      env
    });
  }

  it("simulates version, authentication, models, and invocation from explicit inputs", async () => {
    await expect(runFixture(["version"], { PROVIDER_FIXTURE_VERSION: "9.9.9" })).resolves.toMatchObject({ stdout: "9.9.9" });
    await expect(runFixture(["auth"], { PROVIDER_FIXTURE_AUTH: "unauthenticated" })).resolves.toMatchObject({ stdout: '{"auth":"unauthenticated"}' });
    await expect(runFixture(["models"], { PROVIDER_FIXTURE_MODELS: JSON.stringify([fixtureModel]) })).resolves.toMatchObject({ stdout: JSON.stringify([fixtureModel]) });
    await expect(runFixture(["invoke", "architect", "fixture-model"], { PROVIDER_FIXTURE_INVOKE: "fixture output" })).resolves.toMatchObject({ stdout: '{"output":"fixture output","role":"architect","modelId":"fixture-model","readOnly":false}' });
  });

  it("simulates nonzero and malformed provider behavior from explicit inputs", async () => {
    await expect(runFixture(["models"], { PROVIDER_FIXTURE_EXIT_CODE: "7" })).resolves.toMatchObject({ exitCode: 7 });
    await expect(runFixture(["models"], { PROVIDER_FIXTURE_MALFORMED: "1" })).resolves.toMatchObject({ stdout: "not-json" });
  });
});
