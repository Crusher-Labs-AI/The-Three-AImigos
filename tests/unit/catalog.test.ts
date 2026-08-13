import { describe, expect, it } from "vitest";
import { refreshCatalog } from "../../src/catalog/catalog.js";
import { officialModels } from "../../src/catalog/official-models.js";
import type { CatalogSource } from "../../src/catalog/types.js";

const source = (type: CatalogSource["type"], models: CatalogSource["load"] extends () => Promise<infer T> ? T : never): CatalogSource => ({
  type,
  load: () => Promise.resolve(models)
});

describe("model catalog", () => {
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
