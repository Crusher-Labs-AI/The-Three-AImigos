import { describe, expect, it } from "vitest";
import { CatalogSourceLoadError, createModelCatalog, refreshCatalog } from "../../src/catalog/catalog.js";
import { officialModels } from "../../src/catalog/official-models.js";
import type { CatalogModel, CatalogSource } from "../../src/catalog/types.js";

const source = (type: CatalogSource["type"], models: CatalogSource["load"] extends () => Promise<infer T> ? T : never): CatalogSource => ({
  type,
  load: () => Promise.resolve(models)
});

describe("model catalog", () => {
  it("clones and deeply freezes accepted models", () => {
    const input: CatalogModel = {
      provider: "openai", id: "immutable", displayName: "Immutable", availability: "verified",
      capabilities: { reasoning: "high" as const, multimodalInput: ["image" as const] },
      source: { type: "account-discovery" as const, url: "https://example.com/model" },
      observedAt: "2026-08-12T00:00:00Z"
    };
    const catalog = createModelCatalog([input]);
    (input.capabilities as { reasoning: string }).reasoning = "low";
    (input.capabilities.multimodalInput as string[]).push("image");
    (input.source as { url: string }).url = "https://example.com/changed";
    const accepted = catalog.models[0];
    expect(accepted).toBeDefined();
    if (accepted === undefined) throw new Error("Expected accepted model");

    expect(accepted).toMatchObject({ capabilities: { reasoning: "high", multimodalInput: ["image"] }, source: { url: "https://example.com/model" } });
    expect(accepted.observedAt).toBe("2026-08-12T00:00:00.000Z");
    expect(Object.isFrozen(accepted)).toBe(true);
    expect(Object.isFrozen(accepted.capabilities)).toBe(true);
    expect(Object.isFrozen(accepted.capabilities.multimodalInput)).toBe(true);
    expect(Object.isFrozen(accepted.source)).toBe(true);
    expect(Object.isFrozen(catalog.models)).toBe(true);
    expect(() => ((accepted.capabilities as { reasoning?: string }).reasoning = "low")).toThrow();
  });

  it("validates catalog models at the constructor boundary and prevents official verification bypass", () => {
    const valid = {
      provider: "openai", id: "model", displayName: "Model", availability: "verified",
      capabilities: {}, source: { type: "official-documentation", url: "https://example.com/model" }, observedAt: "2026-08-12T00:00:00Z"
    } as const;
    expect(createModelCatalog([valid]).models[0]?.availability).toBe("known");

    for (const malformed of [
      { ...valid, provider: "secret-provider" },
      { ...valid, id: "" },
      { ...valid, displayName: "" },
      { ...valid, availability: "maybe" },
      { ...valid, source: { type: "rumor" } },
      { ...valid, source: { type: "account-discovery", url: "not a url" } },
      { ...valid, capabilities: { reasoning: "extreme" } },
      { ...valid, observedAt: "2026-08-12T00:00:00" },
      { ...valid, observedAt: "not-a-date" }
    ]) expect(() => createModelCatalog([malformed as never])).toThrow(/catalog model.*index 0/i);
  });

  it("identifies malformed source records by source and index", async () => {
    await expect(refreshCatalog({ sources: [source("cli-metadata", [{
      provider: "openai", id: "bad", displayName: "Bad", availability: "known", capabilities: { speed: "instant" }, observedAt: "2026-08-12T00:00:00Z"
    } as never])], includeOfficial: false })).rejects.toThrow(/cli-metadata.*index 0/i);
  });

  it("selects the chronologically newest record after normalizing RFC3339 offsets", async () => {
    const catalog = await refreshCatalog({ sources: [source("cli-metadata", [
      { provider: "openai", id: "same", displayName: "Older offset", availability: "known", capabilities: {}, observedAt: "2026-08-12T01:00:00+02:00" },
      { provider: "openai", id: "same", displayName: "Newer UTC", availability: "known", capabilities: {}, observedAt: "2026-08-12T00:30:00Z" }
    ])], includeOfficial: false });
    expect(catalog.models[0]).toMatchObject({ displayName: "Newer UTC", observedAt: "2026-08-12T00:30:00.000Z" });
  });

  it("resolves exact conflicting ties independently of input order", () => {
    const records: CatalogModel[] = [
      { provider: "openai", id: "same", displayName: "Same", availability: "known", capabilities: { multimodalInput: ["video", "image"] as const, speed: "fast" as const }, source: { type: "cli-metadata" as const, url: "https://example.com/z" }, observedAt: "2026-08-12T00:00:00Z" },
      { provider: "openai", id: "same", displayName: "Same", availability: "verified", capabilities: { multimodalInput: ["image"] as const, speed: "slow" as const }, source: { type: "cli-metadata" as const, url: "https://example.com/a" }, observedAt: "2026-08-12T00:00:00Z" }
    ];
    expect(createModelCatalog(records).models[0]).toEqual(createModelCatalog([...records].reverse()).models[0]);
  });

  it("uses code-unit ordering for composed and decomposed Unicode conflict ties", () => {
    const records: CatalogModel[] = [
      { provider: "openai", id: "same", displayName: "\u00e9", availability: "known", capabilities: {}, source: { type: "cli-metadata" }, observedAt: "2026-08-12T00:00:00Z" },
      { provider: "openai", id: "same", displayName: "e\u0301", availability: "known", capabilities: {}, source: { type: "cli-metadata" }, observedAt: "2026-08-12T00:00:00Z" }
    ];
    const forward = JSON.stringify(createModelCatalog(records).models[0]);
    const reverse = JSON.stringify(createModelCatalog([...records].reverse()).models[0]);
    expect(forward).toBe(reverse);
    expect(createModelCatalog(records).models[0]?.displayName).toBe("e\u0301");
  });

  it("rejects duplicate multimodal capabilities before they can inflate recommendations", async () => {
    const model = { provider: "openai", id: "dup", displayName: "Dup", availability: "known", capabilities: { multimodalInput: ["image", "image"] }, source: { type: "cli-metadata" }, observedAt: "2026-08-12T00:00:00Z" };
    expect(() => createModelCatalog([model] as never)).toThrow(/catalog model.*index 0/i);
    await expect(refreshCatalog({ sources: [{ type: "cli-metadata", load: () => Promise.resolve([{ provider: model.provider, id: model.id, displayName: model.displayName, availability: model.availability, capabilities: model.capabilities, sourceUrl: "https://example.com", observedAt: model.observedAt }]) }], includeOfficial: false })).rejects.toThrow(/catalog model.*index 0/i);
  });

  it("controls public boundary errors before dereferencing hostile inputs", async () => {
    for (const value of [null, {}, "catalog", 1]) expect(() => createModelCatalog(value as never)).toThrow("Invalid catalog input");
    for (const context of [null, [], "context", 1]) await expect(refreshCatalog(context as never)).rejects.toThrow("Invalid catalog context");
    await expect(refreshCatalog({ sources: null })).rejects.toThrow("Invalid catalog sources");
    await expect(refreshCatalog({ sources: [null], includeOfficial: false })).rejects.toThrow("Invalid catalog source at index 0");
    await expect(refreshCatalog({ sources: [{ type: "cli-metadata" }], includeOfficial: false })).rejects.toThrow("Invalid catalog source load at index 0");
    await expect(refreshCatalog({ sources: [{ type: "cli-metadata", load: 1 }], includeOfficial: false })).rejects.toThrow("Invalid catalog source load at index 0");
    await expect(refreshCatalog({ sources: [{ type: "cli-metadata", load: () => Promise.resolve(null) }], includeOfficial: false })).rejects.toThrow("Invalid cli-metadata source result at index 0");
  });

  it("rejects unsafe ids, display names, and provenance protocols while trimming text", async () => {
    const valid = { provider: "openai", id: " provider/model:v1_2.0 ", displayName: " Model Name ", availability: "known", capabilities: {}, source: { type: "cli-metadata", url: "https://example.com" }, observedAt: "2026-08-12T00:00:00Z" } as const;
    expect(createModelCatalog([valid]).models[0]).toMatchObject({ id: "provider/model:v1_2.0", displayName: "Model Name" });
    for (const id of ["", "-bad", ".bad", "_bad", ":bad", "/bad", "has space", "bad\0id", "https://bad", "bad?id", "bad#id"])
      expect(() => createModelCatalog([{ ...valid, id }] as never)).toThrow(/catalog model/i);
    expect(() => createModelCatalog([{ ...valid, displayName: "bad\nname" }] as never)).toThrow(/catalog model/i);
    for (const url of ["javascript:alert(1)", "data:text/plain,x", "file:///tmp/x", "ftp://example.com/x"])
      expect(() => createModelCatalog([{ ...valid, source: { ...valid.source, url } }] as never)).toThrow(/catalog model/i);
    for (const sourceUrl of ["javascript:alert(1)", "data:text/plain,x", "file:///tmp/x", "ftp://example.com/x"])
      await expect(refreshCatalog({ sources: [{ type: "cli-metadata", load: () => Promise.resolve([{ provider: valid.provider, id: valid.id, displayName: valid.displayName, availability: valid.availability, capabilities: valid.capabilities, sourceUrl, observedAt: valid.observedAt }]) }], includeOfficial: false })).rejects.toThrow(/catalog model/i);
  });

  it("wraps loader failures with useful sanitized metadata only", async () => {
    const secret = "TOP_SECRET_TOKEN";
    const cause = Object.assign(new Error(`failed ${secret}`), { code: "ETIMEDOUT", stdout: secret, stderr: secret });
    let caught: unknown;
    try { await refreshCatalog({ sources: [{ type: "cli-metadata", load: () => Promise.reject(cause) }], includeOfficial: false }); }
    catch (error) { caught = error; }
    expect(caught).toBeInstanceOf(CatalogSourceLoadError);
    expect(caught).toMatchObject({ sourceType: "cli-metadata", sourceIndex: 0, causeCategory: "error", causeName: "Error", causeCode: "ETIMEDOUT" });
    const rendered = [String(caught), JSON.stringify(caught), (caught as Error).stack, String((caught as Error & { cause?: unknown }).cause)].join("\n");
    expect(rendered).not.toContain(secret);
  });

  it("keeps official documented models known and preserves their provenance", async () => {
    const catalog = await refreshCatalog();
    const openAI = catalog.get("openai", "gpt-5.5");

    expect(openAI).toMatchObject({
      availability: "known",
      source: { type: "official-documentation", url: "https://developers.openai.com/api/docs/models/gpt-5.5" },
      observedAt: "2026-08-12T00:00:00.000Z"
    });
    expect(officialModels.map(model => model.id)).not.toContain("gemini-3.5-pro");
    expect(officialModels).toHaveLength(4);
  });

  it("uses account discovery ahead of CLI and official metadata without promoting lower-priority access", async () => {
    const catalog = await refreshCatalog({ sources: [
      source("official-documentation", [{ provider: "openai", id: "gpt-5.5", displayName: "Documented", availability: "known", capabilities: {}, sourceUrl: "https://docs.example/model", observedAt: "2026-08-12T00:00:00.000Z" }]),
      source("cli-metadata", [{ provider: "openai", id: "gpt-5.5", displayName: "CLI", availability: "known", capabilities: {}, observedAt: "2026-08-11T00:00:00.000Z" }]),
      source("account-discovery", [{ provider: "openai", id: "gpt-5.5", displayName: "Account", availability: "verified", capabilities: { reasoning: "high" }, observedAt: "2026-08-10T00:00:00.000Z" }])
    ], includeOfficial: false });

    expect(catalog.models).toHaveLength(1);
    expect(catalog.get("openai", "gpt-5.5")).toMatchObject({
      displayName: "Account",
      availability: "verified",
      source: { type: "account-discovery" },
      observedAt: "2026-08-10T00:00:00.000Z"
    });
  });

  it("deduplicates by provider and id deterministically", async () => {
    const cli = source("cli-metadata", [
      { provider: "xai", id: "same", displayName: "X", availability: "known", capabilities: {}, observedAt: "2026-08-12T00:00:00.000Z" },
      { provider: "openai", id: "same", displayName: "O", availability: "known", capabilities: {}, observedAt: "2026-08-12T00:00:00.000Z" },
      { provider: "openai", id: "same", displayName: "duplicate", availability: "known", capabilities: {}, observedAt: "2026-08-11T00:00:00.000Z" }
    ]);
    const catalog = await refreshCatalog({ sources: [cli], includeOfficial: false });

    expect(catalog.models.map(model => `${model.provider}:${model.id}:${model.displayName}`)).toEqual([
      "openai:same:O",
      "xai:same:X"
    ]);
  });
});
