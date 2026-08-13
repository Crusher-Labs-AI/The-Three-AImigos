import { describe, expect, it } from "vitest";
import { createModelCatalog } from "../../src/catalog/catalog.js";
import { recommendModels } from "../../src/catalog/recommend.js";
import type { CatalogModel, ModelCapabilities } from "../../src/catalog/types.js";

function model(provider: CatalogModel["provider"], id: string, capabilities: ModelCapabilities, availability: CatalogModel["availability"] = "verified"): CatalogModel {
  return { provider, id, displayName: id, availability, capabilities, source: { type: "account-discovery" }, observedAt: "2026-08-12T00:00:00.000Z" };
}

describe("model recommendations", () => {
  it("ranks Architect models from declared coding and reasoning capabilities", () => {
    const catalog = createModelCatalog([
      model("anthropic", "general", { reasoning: "medium", stability: "stable" }),
      model("openai", "builder", { agenticCoding: true, reasoning: "high", structuredOutput: true, stability: "stable" })
    ]);

    const ranked = recommendModels("architect", catalog);
    expect(ranked[0]?.model.id).toBe("builder");
    expect(ranked[0]?.reasons).toContain("strong agentic coding");
  });

  it("ranks a viable cross-provider Auditor ahead of an otherwise equal same-provider model", () => {
    const capabilities: ModelCapabilities = { reasoning: "high", structuredOutput: true, stability: "stable" };
    const catalog = createModelCatalog([
      model("openai", "same-provider", capabilities),
      model("anthropic", "independent", capabilities)
    ]);

    const ranked = recommendModels("auditor", catalog, { architectProvider: "openai" });
    expect(ranked[0]?.model.provider).toBe("anthropic");
    expect(ranked[0]?.reasons).toContain("cross-provider independence");
  });

  it("ranks viable auditor independence as a tier above a stronger same-provider model", () => {
    const catalog = createModelCatalog([
      model("openai", "stronger", { reasoning: "high", agenticCoding: true, structuredOutput: true, context: "very-large", stability: "stable", speed: "fast", cost: "low" }),
      model("anthropic", "independent", {})
    ]);
    const ranked = recommendModels("auditor", catalog, { architectProvider: "openai" });
    expect(ranked.map(item => item.model.id)).toEqual(["independent", "stronger"]);
    expect(ranked[0]?.reasons).toContain("cross-provider independence");
    expect(ranked[0]?.score).toBe(0);
  });

  it("returns only deeply frozen ranking state", () => {
    const ranked = recommendModels("architect", createModelCatalog([model("openai", "one", { reasoning: "high" })]));
    const item = ranked[0];
    expect(item).toBeDefined();
    if (item === undefined) throw new Error("Expected ranked model");
    expect(Object.keys(item).sort()).toEqual(["model", "reasons", "score"]);
    expect(Object.isFrozen(ranked)).toBe(true);
    expect(Object.isFrozen(item)).toBe(true);
    expect(Object.isFrozen(item.reasons)).toBe(true);
    expect(() => ((item as { score: number }).score = 0)).toThrow();
    expect(() => ((item.reasons as string[]).push("mutable"))).toThrow();
  });

  it("values declared multimodal and context capabilities for Visionary", () => {
    const catalog = createModelCatalog([
      model("openai", "reasoner", { reasoning: "high" }),
      model("google-gemini", "vision", { reasoning: "high", multimodalInput: ["image", "video"], context: "very-large" })
    ]);

    const ranked = recommendModels("visionary", catalog);
    expect(ranked[0]?.model.id).toBe("vision");
    expect(ranked[0]?.reasons).toContain("video input supported");
  });

  it("excludes unavailable and deprecated models and breaks ties stably", () => {
    const capabilities: ModelCapabilities = { reasoning: "high" };
    const catalog = createModelCatalog([
      model("xai", "gone", capabilities, "deprecated"),
      model("openai", "zeta", capabilities),
      model("openai", "alpha", capabilities),
      model("anthropic", "offline", capabilities, "unavailable")
    ]);

    expect(recommendModels("architect", catalog).map(item => `${item.model.provider}:${item.model.id}`)).toEqual([
      "openai:alpha",
      "openai:zeta"
    ]);
  });

  it("uses code-unit ordering for final provider and id ties", () => {
    const catalog = createModelCatalog([
      model("openai", "a_a", { reasoning: "high" }),
      model("openai", "a:a", { reasoning: "high" })
    ]);
    expect(recommendModels("architect", catalog).map(item => item.model.id)).toEqual(["a:a", "a_a"]);
  });
});
