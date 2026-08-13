import { z } from "zod";
import { isNativeError } from "node:util/types";
import { ProviderIdSchema } from "../config/schema.js";
import { officialModels } from "./official-models.js";
import type { CatalogModel, CatalogSource, CatalogSourceType, ModelCapabilities, ModelCatalog } from "./types.js";

const sourcePrecedence: Readonly<Record<CatalogSourceType, number>> = {
  "official-documentation": 1,
  "cli-metadata": 2,
  "account-discovery": 3
};

const keyOf = (model: Pick<CatalogModel, "provider" | "id">): string => `${model.provider}\u0000${model.id}`;
const compareCodeUnits = (left: string, right: string): number => left === right ? 0 : left < right ? -1 : 1;

export class CatalogValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "CatalogValidationError";
  }
}

const validationError = (message: string): CatalogValidationError => new CatalogValidationError(message);
const isArray = (value: unknown): value is unknown[] => {
  try { return Array.isArray(value); } catch { return false; }
};
const own = (value: object, key: PropertyKey): boolean => {
  try { return Object.hasOwn(value, key); } catch { return false; }
};
const get = (value: object, key: PropertyKey): { ok: true; value: unknown } | { ok: false } => {
  try { return { ok: true, value: Reflect.get(value, key) }; } catch { return { ok: false }; }
};
const arrayValues = (value: unknown, invalid: (index?: number) => CatalogValidationError): unknown[] => {
  if (!isArray(value)) throw invalid();
  const length = get(value, "length");
  if (!length.ok || typeof length.value !== "number" || !Number.isSafeInteger(length.value) || length.value < 0) throw invalid();
  const values: unknown[] = [];
  for (let index = 0; index < length.value; index += 1) {
    if (!own(value, index)) throw invalid(index);
    const item = get(value, index);
    if (!item.ok) throw invalid(index);
    values.push(item.value);
  }
  return values;
};
const safeParse = <T>(schema: z.ZodType<T>, value: unknown): T | undefined => {
  try {
    const parsed = schema.safeParse(value);
    return parsed.success ? parsed.data : undefined;
  } catch { return undefined; }
};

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
  displayName: z.string()
    .refine(value => !/[\p{Cc}\p{Cf}\u2028\u2029]/u.test(value))
    .transform(value => value.trim())
    .refine(value => value.length > 0),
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
  const inputs = arrayValues(input, index => index === undefined
    ? validationError("Invalid catalog input")
    : validationError(`Invalid catalog model at index ${String(index)}`));
  const byKey = new Map<string, CatalogModel>();
  const validated = inputs.map((candidate, index) => {
    const parsed = safeParse(catalogModelSchema, candidate);
    if (parsed === undefined) throw validationError(`Invalid catalog model at index ${String(index)}`);
    return {
      ...parsed,
      availability: parsed.source.type === "official-documentation" && parsed.availability === "verified"
        ? "known" as const
        : parsed.availability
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
    let nativeError = false;
    try { nativeError = isNativeError(original); } catch { /* hostile proxy */ }
    const category = nativeError ? "error" : typeof original;
    let causeName: string | undefined;
    let causeCode: string | undefined;
    if (nativeError) {
      try { causeName = safeMetadata((original as Error).name); } catch { /* hostile getter */ }
      try { causeCode = safeMetadata((original as Error & { code?: unknown }).code); } catch { /* hostile getter */ }
    }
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
  if (context === null || typeof context !== "object" || isArray(context)) throw validationError("Invalid catalog context");
  let validPrototype = false;
  try {
    const prototype = Reflect.getPrototypeOf(context);
    validPrototype = prototype === Object.prototype || prototype === null;
  } catch { /* hostile proxy */ }
  if (!validPrototype) throw validationError("Invalid catalog context");
  let keys: readonly PropertyKey[];
  try { keys = Reflect.ownKeys(context); } catch { throw validationError("Invalid catalog context"); }
  if (keys.some(key => key !== "sources" && key !== "includeOfficial")) throw validationError("Invalid catalog context");
  const sourcesValue = get(context, "sources");
  const includeOfficialValue = get(context, "includeOfficial");
  if (!sourcesValue.ok || !includeOfficialValue.ok) throw validationError("Invalid catalog context");
  if (includeOfficialValue.value !== undefined && typeof includeOfficialValue.value !== "boolean") throw validationError("Invalid catalog context");
  let sourceInputs: unknown[] = [];
  if (sourcesValue.value !== undefined) {
    sourceInputs = arrayValues(sourcesValue.value, index => index === undefined
      ? validationError("Invalid catalog sources")
      : validationError(`Invalid catalog source at index ${String(index)}`));
  }
  const sources = includeOfficialValue.value === false ? sourceInputs : [...sourceInputs, officialSource()];
  const loaded = await Promise.all(sources.map(async (catalogSource, sourceIndex) => {
    if (catalogSource === null || typeof catalogSource !== "object") throw validationError(`Invalid catalog source at index ${String(sourceIndex)}`);
    const typeValue = get(catalogSource, "type");
    if (!typeValue.ok) throw validationError(`Invalid catalog source at index ${String(sourceIndex)}`);
    const type = safeParse(sourceTypeSchema, typeValue.value);
    if (type === undefined) throw validationError(`Invalid catalog source at index ${String(sourceIndex)}`);
    const loadValue = get(catalogSource, "load");
    if (!loadValue.ok || typeof loadValue.value !== "function") throw validationError(`Invalid catalog source load at index ${String(sourceIndex)}`);
    const load = loadValue.value as unknown as (this: object) => Promise<unknown>;
    let result: unknown;
    try { result = await Reflect.apply(load, catalogSource, []); }
    catch (cause) { throw new CatalogSourceLoadError(type, sourceIndex, cause); }
    const models = arrayValues(result, index => index === undefined
      ? validationError(`Invalid ${type} source result at index ${String(sourceIndex)}`)
      : validationError(`Invalid catalog model from ${type} source ${String(sourceIndex)} at index ${String(index)}`));
    return models.map((model, index) => {
      const parsed = safeParse(catalogModelInputSchema, model);
      if (parsed === undefined) throw validationError(`Invalid catalog model from ${type} source ${String(sourceIndex)} at index ${String(index)}`);
      const { sourceUrl, ...data } = parsed;
      return { ...data, source: { type, ...(sourceUrl === undefined ? {} : { url: sourceUrl }) } } as unknown as CatalogModel;
    });
  }));
  const candidates = loaded.flat();
  return createModelCatalog(candidates);
}
