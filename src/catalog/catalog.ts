import { officialModels } from "./official-models.js";
import type { CatalogModel, CatalogSource, CatalogSourceType, ModelCatalog, RefreshCatalogContext } from "./types.js";

const sourcePrecedence: Readonly<Record<CatalogSourceType, number>> = {
  "official-documentation": 1,
  "cli-metadata": 2,
  "account-discovery": 3
};

const keyOf = (model: Pick<CatalogModel, "provider" | "id">): string => `${model.provider}\u0000${model.id}`;

export function createModelCatalog(input: readonly CatalogModel[]): ModelCatalog {
  const byKey = new Map<string, CatalogModel>();
  for (const model of [...input].sort((left, right) =>
    left.provider.localeCompare(right.provider)
    || left.id.localeCompare(right.id)
    || sourcePrecedence[right.source.type] - sourcePrecedence[left.source.type]
    || right.observedAt.localeCompare(left.observedAt)
    || left.displayName.localeCompare(right.displayName))) {
    if (!byKey.has(keyOf(model))) byKey.set(keyOf(model), Object.freeze({ ...model }));
  }
  const models = Object.freeze([...byKey.values()]);
  return Object.freeze({
    models,
    get: (provider: CatalogModel["provider"], id: string) => byKey.get(`${provider}\u0000${id}`)
  });
}

function officialSource(): CatalogSource {
  return {
    type: "official-documentation",
    load: () => Promise.resolve(officialModels.map(model => ({
      provider: model.provider,
      id: model.id,
      displayName: model.displayName,
      availability: model.availability,
      capabilities: model.capabilities,
      ...(model.source.url === undefined ? {} : { sourceUrl: model.source.url }),
      observedAt: model.observedAt
    })))
  };
}

export async function refreshCatalog(context: RefreshCatalogContext = {}): Promise<ModelCatalog> {
  const sources = [...(context.sources ?? []), ...(context.includeOfficial === false ? [] : [officialSource()])];
  const loaded = await Promise.all(sources.map(async catalogSource => ({ catalogSource, models: await catalogSource.load() })));
  const candidates = loaded.flatMap(({ catalogSource, models }) => models.map(model => ({
    ...model,
    availability: catalogSource.type === "official-documentation" && model.availability === "verified" ? "known" as const : model.availability,
    source: { type: catalogSource.type, ...(model.sourceUrl === undefined ? {} : { url: model.sourceUrl }) }
  })));
  candidates.sort((left, right) =>
    sourcePrecedence[right.source.type] - sourcePrecedence[left.source.type]
    || right.observedAt.localeCompare(left.observedAt)
    || left.provider.localeCompare(right.provider)
    || left.id.localeCompare(right.id)
    || left.displayName.localeCompare(right.displayName));
  return createModelCatalog(candidates);
}
