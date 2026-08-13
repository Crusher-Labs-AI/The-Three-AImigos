import type { ProviderId } from "../config/schema.js";
import type { ProviderAdapter } from "./types.js";
import type { ProviderContext, ProviderStatus } from "./types.js";
import { anthropicAdapter } from "./anthropic.js";
import { openAIAdapter } from "./openai.js";
import { googleAntigravityAdapter } from "./google-antigravity.js";
import { googleGeminiAdapter } from "./google-gemini.js";
import { xaiAdapter } from "./xai.js";

export interface ProviderRegistry {
  get(id: ProviderId): ProviderAdapter | undefined;
  all(): readonly ProviderAdapter[];
}

export function createProviderRegistry(adapters: readonly ProviderAdapter[]): ProviderRegistry {
  const byId = new Map<ProviderId, ProviderAdapter>();

  for (const adapter of adapters) {
    if (byId.has(adapter.id)) {
      throw new Error(`Duplicate provider adapter: ${adapter.id}`);
    }
    byId.set(adapter.id, adapter);
  }

  return {
    get: (id) => byId.get(id),
    all: () => [...byId.values()]
  };
}

export function requiredProviderGroups(): readonly (readonly ProviderId[])[] {
  return [
    ["anthropic"],
    ["openai"],
    ["google-antigravity", "google-gemini"]
  ];
}

export function createDefaultProviderRegistry(adapters: readonly ProviderAdapter[] = [anthropicAdapter, openAIAdapter, googleAntigravityAdapter, googleGeminiAdapter, xaiAdapter]): ProviderRegistry { return createProviderRegistry(adapters); }

export async function detectConfiguredGoogleBackend(id: "google-antigravity" | "google-gemini", context: ProviderContext, registry: ProviderRegistry = createDefaultProviderRegistry()): Promise<ProviderStatus & { health: "healthy" | "unavailable" }> {
  const adapter = registry.get(id); if (adapter === undefined) return { provider: id, installed: false, auth: "unknown", health: "unavailable", recovery: ["reconfigure-google-backend"] };
  const status = await adapter.detect(context); if (status.installed && status.auth === "authenticated") return { ...status, health: "healthy" };
  return { ...status, health: "unavailable", recovery: [...new Set([...status.recovery, "reconfigure-google-backend" as const])] };
}

export function requiredProvidersHealthy(health: { anthropic: boolean; openai: boolean; google: boolean; xai?: boolean }): Promise<boolean> { return Promise.resolve(health.anthropic && health.openai && health.google); }
