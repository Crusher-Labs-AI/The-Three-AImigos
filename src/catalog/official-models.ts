import type { ProviderId } from "../config/schema.js";
import type { CatalogModel } from "./types.js";

const observedAt = "2026-08-12T00:00:00.000Z";

export const officialModels: readonly CatalogModel[] = [
  {
    provider: "anthropic", id: "claude-opus-4-8", displayName: "Claude Opus 4.8", availability: "known",
    capabilities: { agenticCoding: true, reasoning: "high", structuredOutput: true, multimodalInput: ["image"], context: "large", stability: "stable", speed: "slow", cost: "high" },
    source: { type: "official-documentation", url: "https://platform.claude.com/docs/en/about-claude/models/overview" }, observedAt
  },
  {
    provider: "openai", id: "gpt-5.5", displayName: "GPT-5.5", availability: "known",
    capabilities: { agenticCoding: true, reasoning: "high", structuredOutput: true, multimodalInput: ["image"], context: "large", stability: "stable", speed: "medium", cost: "high" },
    source: { type: "official-documentation", url: "https://developers.openai.com/api/docs/models/gpt-5.5" }, observedAt
  },
  {
    provider: "google-gemini", id: "gemini-3.5-flash", displayName: "Gemini 3.5 Flash", availability: "known",
    capabilities: { reasoning: "high", structuredOutput: true, multimodalInput: ["image", "audio", "video"], context: "very-large", stability: "stable", speed: "fast", cost: "low" },
    source: { type: "official-documentation", url: "https://ai.google.dev/gemini-api/docs/models" }, observedAt
  },
  {
    provider: "xai", id: "grok-4.3", displayName: "Grok 4.3", availability: "known",
    capabilities: { reasoning: "high", structuredOutput: true, context: "large", stability: "stable", speed: "medium", cost: "high" },
    source: { type: "official-documentation", url: "https://docs.x.ai/developers/models" }, observedAt
  }
];

export function isOfficialModel(provider: ProviderId, modelId: string): boolean {
  return officialModels.some(model => model.provider === provider && model.id === modelId);
}
