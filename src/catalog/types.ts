import type { ProviderId, RoleId } from "../config/schema.js";
import type { ModelAvailability } from "../providers/types.js";

export type CatalogSourceType = "account-discovery" | "cli-metadata" | "official-documentation";
export type ReasoningLevel = "low" | "medium" | "high";
export type ContextCategory = "standard" | "large" | "very-large";
export type StabilityCategory = "experimental" | "stable";
export type SpeedCategory = "slow" | "medium" | "fast";
export type CostCategory = "low" | "medium" | "high";
export type MultimodalInput = "image" | "audio" | "video";

export interface ModelCapabilities {
  agenticCoding?: boolean;
  reasoning?: ReasoningLevel;
  structuredOutput?: boolean;
  multimodalInput?: readonly MultimodalInput[];
  context?: ContextCategory;
  stability?: StabilityCategory;
  speed?: SpeedCategory;
  cost?: CostCategory;
}

export interface CatalogSourceReference {
  type: CatalogSourceType;
  url?: string;
}

export interface CatalogModel {
  provider: ProviderId;
  id: string;
  displayName: string;
  availability: ModelAvailability;
  capabilities: Readonly<ModelCapabilities>;
  source: Readonly<CatalogSourceReference>;
  observedAt: string;
}

export interface CatalogModelInput {
  provider: ProviderId;
  id: string;
  displayName: string;
  availability: ModelAvailability;
  capabilities: Readonly<ModelCapabilities>;
  sourceUrl?: string;
  observedAt: string;
}

export interface CatalogSource {
  type: CatalogSourceType;
  load(): Promise<readonly CatalogModelInput[]>;
}

export interface ModelCatalog {
  readonly models: readonly CatalogModel[];
  get(provider: ProviderId, id: string): CatalogModel | undefined;
}

export interface RefreshCatalogContext {
  sources?: readonly CatalogSource[];
  includeOfficial?: boolean;
}

export interface RecommendationOptions {
  architectProvider?: ProviderId;
}

export interface RankedModel {
  readonly model: CatalogModel;
  readonly score: number;
  readonly reasons: readonly string[];
}

export type RecommendationRole = RoleId;
