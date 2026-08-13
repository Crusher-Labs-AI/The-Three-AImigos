import type { CatalogModel, ModelCatalog, RankedModel, RecommendationOptions, RecommendationRole } from "./types.js";

const levelScore = { low: 1, medium: 2, high: 3 } as const;
const contextScore = { standard: 1, large: 2, "very-large": 3 } as const;
const speedScore = { slow: 1, medium: 2, fast: 3 } as const;
const costScore = { high: 1, medium: 2, low: 3 } as const;

function score(model: CatalogModel, role: RecommendationRole, options: RecommendationOptions): { score: number; reasons: string[] } {
  const capabilities = model.capabilities;
  const reasons: string[] = [];
  let total = 0;
  if (capabilities.reasoning !== undefined) {
    total += levelScore[capabilities.reasoning] * (role === "auditor" ? 4 : 3);
    reasons.push(`${capabilities.reasoning} reasoning`);
  }
  if (capabilities.agenticCoding === true) {
    total += role === "architect" ? 10 : 2;
    reasons.push("strong agentic coding");
  }
  if (capabilities.structuredOutput === true) {
    total += role === "auditor" ? 5 : 3;
    reasons.push("structured output supported");
  }
  for (const input of capabilities.multimodalInput ?? []) {
    total += role === "visionary" ? 4 : 1;
    reasons.push(`${input} input supported`);
  }
  if (capabilities.context !== undefined) {
    total += contextScore[capabilities.context] * (role === "visionary" ? 3 : 1);
    reasons.push(`${capabilities.context} context`);
  }
  if (capabilities.stability === "stable") { total += 3; reasons.push("stable model"); }
  if (capabilities.stability === "experimental") { total += 1; reasons.push("experimental model"); }
  if (capabilities.speed !== undefined) { total += speedScore[capabilities.speed]; reasons.push(`${capabilities.speed} speed`); }
  if (capabilities.cost !== undefined) { total += costScore[capabilities.cost]; reasons.push(`${capabilities.cost} cost`); }
  if (role === "auditor" && options.architectProvider !== undefined && model.provider !== options.architectProvider) {
    total += 6;
    reasons.push("cross-provider independence");
  }
  return { score: total, reasons };
}

export function recommendModels(role: RecommendationRole, catalog: ModelCatalog, options: RecommendationOptions = {}): RankedModel[] {
  return catalog.models
    .filter(model => model.availability === "verified" || model.availability === "known")
    .map(model => ({ ...model, model, ...score(model, role, options) }))
    .sort((left, right) => right.score - left.score || left.provider.localeCompare(right.provider) || left.id.localeCompare(right.id));
}
