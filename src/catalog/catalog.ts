import { z } from "zod";
import { ProviderIdSchema } from "../config/schema.js";
import { officialModels } from "./official-models.js";
import type { CatalogModel, CatalogModelInput, CatalogSource, CatalogSourceType, ModelCapabilities, ModelCatalog, RefreshCatalogContext } from "./types.js";

const sourcePrecedence: Readonly<Record<CatalogSourceType, number>> = {
  "official-documentation": 1,
  "cli-metadata": 2,
  "account-discovery": 3
};

const keyOf = (model: Pick<CatalogModel, "provider" | "id">): string => `${model.provider}\u0000${model.id}`;

const sourceTypeSchema = z.enum(["account-discovery", "cli-metadata", "official-documentation"]);
const availabilitySchema = z.enum(["verified", "known", "unavailable", "deprecated"]);
const observedAtSchema = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString());
const capabilitiesSchema = z.object({
  agenticCoding: z.boolean().optional(),
  reasoning: z.enum(["low", "medium", "high"]).optional(),
  structuredOutput: z.boolean().optional(),
  multimodalInput: z.array(z.enum(["image", "audio", "video"])).optional(),
  context: z.enum(["standard", "large", "very-large"]).optional(),
  stability: z.enum(["experimental", "stable"]).optional(),
  speed: z.enum(["slow", "medium", "fast"]).optional(),
  cost: z.enum(["low", "medium", "high"]).optional()
}).strict();
const modelFields = {
  provider: ProviderIdSchema,
  id: z.string().min(1),
  displayName: z.string().min(1),
  availability: availabilitySchema,
  capabilities: capabilitiesSchema,
  observedAt: observedAtSchema
};
const catalogModelSchema = z.object({
  ...modelFields,
  source: z.object({ type: sourceTypeSchema, url: z.url().optional() }).strict()
}).strict();
const catalogModelInputSchema = z.object({ ...modelFields, sourceUrl: z.url().optional() }).strict();

function freezeModel(model: CatalogModel): CatalogModel {
  const capabilities: Readonly<ModelCapabilities> = Object.freeze({
    ...model.capabilities,
    ...(model.capabilities.multimodalInput === undefined
      ? {}
      : { multimodalInput: Object.freeze([...model.capabilities.multimodalInput]) })
  });
  return Object.freeze({
    ...model,
    capabilities,
    source: Object.freeze({ ...model.source })
  });
}

function canonicalModel(model: CatalogModel): string {
  const capabilities = model.capabilities;
  return JSON.stringify({
    availability: model.availability,
    displayName: model.displayName,
    capabilities: {
      agenticCoding: capabilities.agenticCoding ?? null,
      reasoning: capabilities.reasoning ?? null,
      structuredOutput: capabilities.structuredOutput ?? null,
      multimodalInput: [...(capabilities.multimodalInput ?? [])].sort(),
      context: capabilities.context ?? null,
      stability: capabilities.stability ?? null,
      speed: capabilities.speed ?? null,
      cost: capabilities.cost ?? null
    },
    source: { type: model.source.type, url: model.source.url ?? null }
  });
}

function compareModels(left: CatalogModel, right: CatalogModel): number {
  return left.provider.localeCompare(right.provider)
    || left.id.localeCompare(right.id)
    || sourcePrecedence[right.source.type] - sourcePrecedence[left.source.type]
    || right.observedAt.localeCompare(left.observedAt)
    || canonicalModel(left).localeCompare(canonicalModel(right));
}

export function createModelCatalog(input: readonly CatalogModel[]): ModelCatalog {
  const byKey = new Map<string, CatalogModel>();
  const validated = input.map((candidate, index) => {
    const parsed = catalogModelSchema.safeParse(candidate);
    if (!parsed.success) throw new Error(`Invalid catalog model at index ${String(index)}`);
    return {
      ...parsed.data,
      availability: parsed.data.source.type === "official-documentation" && parsed.data.availability === "verified"
        ? "known" as const
        : parsed.data.availability
    } as unknown as CatalogModel;
  });
  for (const model of validated.sort(compareModels)) {
    if (!byKey.has(keyOf(model))) byKey.set(keyOf(model), freezeModel(model));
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
  const loaded = await Promise.all(sources.map(async (catalogSource, sourceIndex) => {
    const type = sourceTypeSchema.safeParse(catalogSource.type);
    if (!type.success) throw new Error(`Invalid catalog source at index ${String(sourceIndex)}`);
    let models: readonly CatalogModelInput[];
    try { models = await catalogSource.load(); }
    catch { throw new Error(`Failed to load ${type.data} source at index ${String(sourceIndex)}`); }
    if (!Array.isArray(models)) throw new Error(`Invalid ${type.data} source result at index ${String(sourceIndex)}`);
    return { type: type.data, sourceIndex, models };
  }));
  const candidates = loaded.flatMap(({ type, sourceIndex, models }) => models.map((model, index) => {
    const parsed = catalogModelInputSchema.safeParse(model);
    if (!parsed.success) throw new Error(`Invalid catalog model from ${type} source ${String(sourceIndex)} at index ${String(index)}`);
    const { sourceUrl, ...data } = parsed.data;
    return {
      ...data,
      source: { type, ...(sourceUrl === undefined ? {} : { url: sourceUrl }) }
    } as unknown as CatalogModel;
  }));
  return createModelCatalog(candidates);
}
