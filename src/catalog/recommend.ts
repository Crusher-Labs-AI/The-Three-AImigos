import type { CatalogModel, ModelCatalog, RankedModel, RecommendationOptions, RecommendationRole } from "./types.js";

const levelScore = { low: 1, medium: 2, high: 3 } as const;
const contextScore = { standard: 1, large: 2, "very-large": 3 } as const;
const speedScore = { slow: 1, medium: 2, fast: 3 } as const;
const costScore = { high: 1, medium: 2, low: 3 } as const;
const compareCodeUnits = (left: string, right: string): number => left === right ? 0 : left < right ? -1 : 1;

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
    reasons.push("cross-provider independence");
  }
  return { score: total, reasons };
}

export function recommendModels(role: RecommendationRole, catalog: ModelCatalog, options: RecommendationOptions = {}): readonly RankedModel[] {
  const ranked = catalog.models
    .filter(model => model.availability === "verified" || model.availability === "known")
    .map(model => {
      const result = score(model, role, options);
      return Object.freeze({ model, score: result.score, reasons: Object.freeze(result.reasons) });
    })
    .sort((left, right) => {
      if (role === "auditor" && options.architectProvider !== undefined) {
        const leftIndependent = left.model.provider !== options.architectProvider;
        const rightIndependent = right.model.provider !== options.architectProvider;
        if (leftIndependent !== rightIndependent) return leftIndependent ? -1 : 1;
      }
      return right.score - left.score
        || compareCodeUnits(left.model.provider, right.model.provider)
        || compareCodeUnits(left.model.id, right.model.id);
    });
  return Object.freeze(ranked);
}
