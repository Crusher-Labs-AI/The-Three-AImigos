import { z } from "zod";
import { ProviderIdSchema } from "../config/schema.js";
import { officialModels } from "./official-models.js";
import type { CatalogModel, CatalogModelInput, CatalogSource, CatalogSourceType, ModelCapabilities, ModelCatalog } from "./types.js";

const sourcePrecedence: Readonly<Record<CatalogSourceType, number>> = {
  "official-documentation": 1,
  "cli-metadata": 2,
  "account-discovery": 3
};

const keyOf = (model: Pick<CatalogModel, "provider" | "id">): string => `${model.provider}\u0000${model.id}`;
const compareCodeUnits = (left: string, right: string): number => left === right ? 0 : left < right ? -1 : 1;

const sourceTypeSchema = z.enum(["account-discovery", "cli-metadata", "official-documentation"]);
const availabilitySchema = z.enum(["verified", "known", "unavailable", "deprecated"]);
const observedAtSchema = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString());
const capabilitiesSchema = z.object({
  agenticCoding: z.boolean().optional(),
  reasoning: z.enum(["low", "medium", "high"]).optional(),
  structuredOutput: z.boolean().optional(),
  multimodalInput: z.array(z.enum(["image", "audio", "video"])).refine(values => new Set(values).size === values.length).optional(),
  context: z.enum(["standard", "large", "very-large"]).optional(),
  stability: z.enum(["experimental", "stable"]).optional(),
  speed: z.enum(["slow", "medium", "fast"]).optional(),
  cost: z.enum(["low", "medium", "high"]).optional()
}).strict();
const modelFields = {
  provider: ProviderIdSchema,
  id: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/).refine(value => !value.includes("://")),
  displayName: z.string().trim().min(1).refine(value => {
    for (let index = 0; index < value.length; index += 1) {
      const code = value.charCodeAt(index);
      if (code < 32 || (code >= 127 && code <= 159)) return false;
    }
    return true;
  }),
  availability: availabilitySchema,
  capabilities: capabilitiesSchema,
  observedAt: observedAtSchema
};
const webUrlSchema = z.url().refine(value => {
  try {
    const protocol = new URL(value).protocol;
    return protocol === "http:" || protocol === "https:";
  } catch { return false; }
});
const catalogModelSchema = z.object({
  ...modelFields,
  source: z.object({ type: sourceTypeSchema, url: webUrlSchema.optional() }).strict()
}).strict();
const catalogModelInputSchema = z.object({ ...modelFields, sourceUrl: webUrlSchema.optional() }).strict();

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
      multimodalInput: [...(capabilities.multimodalInput ?? [])].sort(compareCodeUnits),
      context: capabilities.context ?? null,
      stability: capabilities.stability ?? null,
      speed: capabilities.speed ?? null,
      cost: capabilities.cost ?? null
    },
    source: { type: model.source.type, url: model.source.url ?? null }
  });
}

function compareModels(left: CatalogModel, right: CatalogModel): number {
  return compareCodeUnits(left.provider, right.provider)
    || compareCodeUnits(left.id, right.id)
    || sourcePrecedence[right.source.type] - sourcePrecedence[left.source.type]
    || compareCodeUnits(right.observedAt, left.observedAt)
    || compareCodeUnits(canonicalModel(left), canonicalModel(right));
}

export function createModelCatalog(input: unknown): ModelCatalog {
  if (!Array.isArray(input)) throw new Error("Invalid catalog input");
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

const safeMetadata = (value: unknown): string | undefined => {
  if (typeof value !== "string" && typeof value !== "number") return undefined;
  const text = String(value);
  return /^[A-Za-z][A-Za-z0-9._:-]{0,63}$/.test(text) ? text : undefined;
};

export class CatalogSourceLoadError extends Error {
  readonly sourceType: CatalogSourceType;
  readonly sourceIndex: number;
  readonly causeCategory: string;
  readonly causeName: string | undefined;
  readonly causeCode: string | undefined;

  constructor(sourceType: CatalogSourceType, sourceIndex: number, original: unknown) {
    const category = original instanceof Error ? "error" : typeof original;
    let causeName: string | undefined;
    let causeCode: string | undefined;
    try { causeName = safeMetadata(original instanceof Error ? original.name : undefined); } catch { /* hostile getter */ }
    try { causeCode = safeMetadata(original !== null && typeof original === "object" ? (original as { code?: unknown }).code : undefined); } catch { /* hostile getter */ }
    const sanitized = new Error([category, causeName, causeCode].filter(Boolean).join(":"));
    super(`Failed to load ${sourceType} source at index ${String(sourceIndex)}`, { cause: sanitized });
    this.name = "CatalogSourceLoadError";
    this.sourceType = sourceType;
    this.sourceIndex = sourceIndex;
    this.causeCategory = category;
    this.causeName = causeName;
    this.causeCode = causeCode;
  }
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

export async function refreshCatalog(context: unknown = {}): Promise<ModelCatalog> {
  if (context === null || typeof context !== "object" || Array.isArray(context)
    || (Object.getPrototypeOf(context) !== Object.prototype && Object.getPrototypeOf(context) !== null)) {
    throw new Error("Invalid catalog context");
  }
  const contextRecord = context as Record<string, unknown>;
  if (contextRecord.sources !== undefined && !Array.isArray(contextRecord.sources)) throw new Error("Invalid catalog sources");
  const sourceInputs: readonly unknown[] = contextRecord.sources === undefined ? [] : contextRecord.sources as readonly unknown[];
  const sources: readonly unknown[] = [...sourceInputs, ...(contextRecord.includeOfficial === false ? [] : [officialSource()])];
  const loaded = await Promise.all(sources.map(async (catalogSource, sourceIndex) => {
    if (catalogSource === null || typeof catalogSource !== "object") throw new Error(`Invalid catalog source at index ${String(sourceIndex)}`);
    const sourceRecord = catalogSource as Record<string, unknown>;
    const type = sourceTypeSchema.safeParse(sourceRecord.type);
    if (!type.success) throw new Error(`Invalid catalog source at index ${String(sourceIndex)}`);
    const load = sourceRecord.load;
    if (typeof load !== "function") throw new Error(`Invalid catalog source load at index ${String(sourceIndex)}`);
    let result: unknown;
    try { result = await (load as () => Promise<unknown>)(); }
    catch (cause) { throw new CatalogSourceLoadError(type.data, sourceIndex, cause); }
    if (!Array.isArray(result)) throw new Error(`Invalid ${type.data} source result at index ${String(sourceIndex)}`);
    return { type: type.data, sourceIndex, models: result as readonly CatalogModelInput[] };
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
