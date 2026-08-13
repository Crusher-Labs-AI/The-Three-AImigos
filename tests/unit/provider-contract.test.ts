import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { createProviderRegistry, requiredProviderGroups } from "../../src/providers/registry.js";
import type {
  ModelAccess,
  ModelDescriptor,
  ProviderAdapter,
  ProviderContext,
  ProviderInvocation,
  ProviderInvocationResult,
  ProviderStatus
} from "../../src/providers/types.js";
import { runProcess } from "../../src/runtime/process-runner.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = resolve(root, "tests/fixtures/bin/provider-fixture.mjs");

const context: ProviderContext = {
  cwd: root,
  runProcess
};

function fixtureAdapter(id: "anthropic" | "openai" = "anthropic"): ProviderAdapter {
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
        timeoutMs: 2_000
      });
      return JSON.parse(result.stdout) as ModelDescriptor[];
    },
    validateModel(modelId: string): Promise<ModelAccess> {
      return Promise.resolve({ modelId, availability: "verified", recovery: [] });
    },
    invoke(request: ProviderInvocation): Promise<ProviderInvocationResult> {
      return Promise.resolve({ provider: id, role: request.role, modelId: request.modelId, state: "completed", output: "fixture response", recovery: [] });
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
    await expect(runFixture(["models"], { PROVIDER_FIXTURE_MODELS: '[{"id":"fixture-two","availability":"known"}]' })).resolves.toMatchObject({ stdout: '[{"id":"fixture-two","availability":"known"}]' });
    await expect(runFixture(["invoke", "architect", "fixture-model"], { PROVIDER_FIXTURE_INVOKE: "fixture output" })).resolves.toMatchObject({ stdout: '{"output":"fixture output","role":"architect","modelId":"fixture-model"}' });
  });

  it("simulates nonzero and malformed provider behavior from explicit inputs", async () => {
    await expect(runFixture(["models"], { PROVIDER_FIXTURE_EXIT_CODE: "7" })).resolves.toMatchObject({ exitCode: 7 });
    await expect(runFixture(["models"], { PROVIDER_FIXTURE_MALFORMED: "1" })).resolves.toMatchObject({ stdout: "not-json" });
  });
});
