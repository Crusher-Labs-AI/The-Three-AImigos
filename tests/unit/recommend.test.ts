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
});
