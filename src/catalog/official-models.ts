import type { ProviderId } from "../config/schema.js";
import type { CatalogModel, ModelCapabilities } from "./types.js";

type SelectableProvider = Exclude<ProviderId, "google-antigravity">;

const observedAt = "2026-08-16T00:00:00.000Z";
const sourceUrls: Readonly<Record<SelectableProvider, string>> = {
  anthropic: "https://platform.claude.com/docs/en/about-claude/model-deprecations",
  openai: "https://developers.openai.com/api/docs/models/all",
  "google-gemini": "https://ai.google.dev/gemini-api/docs/models",
  xai: "https://docs.x.ai/developers/models"
};

const profiles = {
  premiumAgent: { agenticCoding: true, reasoning: "high", structuredOutput: true, multimodalInput: ["image"], context: "very-large", stability: "stable", speed: "slow", cost: "high" },
  flagshipAgent: { agenticCoding: true, reasoning: "high", structuredOutput: true, multimodalInput: ["image"], context: "very-large", stability: "stable", speed: "medium", cost: "high" },
  balancedAgent: { agenticCoding: true, reasoning: "medium", structuredOutput: true, multimodalInput: ["image"], context: "very-large", stability: "stable", speed: "medium", cost: "medium" },
  fastAgent: { agenticCoding: true, reasoning: "medium", structuredOutput: true, multimodalInput: ["image"], context: "large", stability: "stable", speed: "fast", cost: "low" },
  fastGeneral: { reasoning: "medium", structuredOutput: true, multimodalInput: ["image"], context: "large", stability: "stable", speed: "fast", cost: "low" },
  economyGeneral: { reasoning: "low", structuredOutput: true, multimodalInput: ["image"], context: "large", stability: "stable", speed: "fast", cost: "low" },
  reasoning: { reasoning: "high", structuredOutput: true, multimodalInput: ["image"], context: "large", stability: "stable", speed: "slow", cost: "high" },
  geminiFlagship: { reasoning: "high", structuredOutput: true, multimodalInput: ["image", "audio", "video"], context: "very-large", stability: "stable", speed: "fast", cost: "low" },
  geminiBalanced: { reasoning: "medium", structuredOutput: true, multimodalInput: ["image", "audio", "video"], context: "very-large", stability: "stable", speed: "fast", cost: "low" },
  geminiPreview: { reasoning: "high", structuredOutput: true, multimodalInput: ["image", "audio", "video"], context: "very-large", stability: "experimental", speed: "medium", cost: "high" },
  geminiEconomy: { reasoning: "low", structuredOutput: true, multimodalInput: ["image", "audio", "video"], context: "very-large", stability: "stable", speed: "fast", cost: "low" },
  buildPreview: { agenticCoding: true, reasoning: "medium", structuredOutput: true, context: "large", stability: "experimental", speed: "fast", cost: "medium" }
} as const satisfies Readonly<Record<string, Readonly<ModelCapabilities>>>;

type ModelProfile = keyof typeof profiles;
type ModelDefinition = readonly [id: string, displayName: string, profile: ModelProfile];

const modelsFor = (provider: SelectableProvider, definitions: readonly ModelDefinition[]): readonly CatalogModel[] => definitions.map(([id, displayName, profile]) => ({
  provider,
  id,
  displayName,
  availability: "known",
  capabilities: profiles[profile],
  source: { type: "official-documentation", url: sourceUrls[provider] },
  observedAt
}));

const anthropicModels = modelsFor("anthropic", [
  ["claude-fable-5", "Claude Fable 5", "premiumAgent"],
  ["claude-opus-5", "Claude Opus 5", "premiumAgent"],
  ["claude-opus-4-8", "Claude Opus 4.8", "premiumAgent"],
  ["claude-opus-4-7", "Claude Opus 4.7", "premiumAgent"],
  ["claude-opus-4-6", "Claude Opus 4.6", "premiumAgent"],
  ["claude-opus-4-5-20251101", "Claude Opus 4.5", "premiumAgent"],
  ["claude-sonnet-5", "Claude Sonnet 5", "fastAgent"],
  ["claude-sonnet-4-6", "Claude Sonnet 4.6", "fastAgent"],
  ["claude-sonnet-4-5-20250929", "Claude Sonnet 4.5", "fastAgent"],
  ["claude-haiku-4-5-20251001", "Claude Haiku 4.5", "fastGeneral"]
]);

const openAIModels = modelsFor("openai", [
  ["gpt-5.6-sol", "GPT-5.6 Sol", "flagshipAgent"],
  ["gpt-5.6-terra", "GPT-5.6 Terra", "balancedAgent"],
  ["gpt-5.6-luna", "GPT-5.6 Luna", "fastAgent"],
  ["gpt-5.5", "GPT-5.5", "flagshipAgent"],
  ["gpt-5.5-pro", "GPT-5.5 Pro", "premiumAgent"],
  ["gpt-5.4", "GPT-5.4", "balancedAgent"],
  ["gpt-5.4-pro", "GPT-5.4 Pro", "premiumAgent"],
  ["gpt-5.4-mini", "GPT-5.4 Mini", "fastAgent"],
  ["gpt-5.4-nano", "GPT-5.4 Nano", "economyGeneral"],
  ["gpt-5.3-codex", "GPT-5.3 Codex", "balancedAgent"],
  ["gpt-5.2", "GPT-5.2", "balancedAgent"],
  ["gpt-5.2-pro", "GPT-5.2 Pro", "premiumAgent"],
  ["gpt-5.1", "GPT-5.1", "balancedAgent"],
  ["gpt-5", "GPT-5", "balancedAgent"],
  ["gpt-5-pro", "GPT-5 Pro", "premiumAgent"],
  ["gpt-5-mini", "GPT-5 Mini", "fastAgent"],
  ["gpt-5-nano", "GPT-5 Nano", "economyGeneral"],
  ["o3-pro", "o3 Pro", "reasoning"],
  ["o3", "o3", "reasoning"],
  ["gpt-4.1", "GPT-4.1", "balancedAgent"],
  ["gpt-4.1-mini", "GPT-4.1 Mini", "fastGeneral"],
  ["gpt-4o", "GPT-4o", "fastGeneral"],
  ["gpt-4o-mini", "GPT-4o Mini", "economyGeneral"]
]);

const geminiModels = modelsFor("google-gemini", [
  ["gemini-3.7-flash", "Gemini 3.7 Flash", "geminiFlagship"],
  ["gemini-3.6-flash", "Gemini 3.6 Flash", "geminiFlagship"],
  ["gemini-3.5-flash", "Gemini 3.5 Flash", "geminiFlagship"],
  ["gemini-3.5-flash-lite", "Gemini 3.5 Flash-Lite", "geminiBalanced"],
  ["gemini-3.1-flash-lite", "Gemini 3.1 Flash-Lite", "geminiBalanced"],
  ["gemini-3.1-pro-preview", "Gemini 3.1 Pro Preview", "geminiPreview"],
  ["gemini-3-flash-preview", "Gemini 3 Flash Preview", "geminiBalanced"],
  // gemini-2.5-pro is intentionally absent: Google reports it as "no longer available to new
  // users", so offering it produces a selectable model that cannot pass an access probe.
  ["gemini-2.5-flash", "Gemini 2.5 Flash", "geminiBalanced"],
  ["gemini-2.5-flash-lite", "Gemini 2.5 Flash-Lite", "geminiEconomy"]
]);

const xAIModels = modelsFor("xai", [
  ["grok-4.6", "Grok 4.6", "flagshipAgent"],
  ["grok-4.3", "Grok 4.3", "flagshipAgent"],
  ["grok-build-0.1", "Grok Build 0.1", "buildPreview"]
]);

export const officialModels: readonly CatalogModel[] = Object.freeze([
  ...anthropicModels,
  ...openAIModels,
  ...geminiModels,
  ...xAIModels
]);

export function isOfficialModel(provider: ProviderId, modelId: string): boolean {
  return officialModels.some(model => model.provider === provider && model.id === modelId);
}
