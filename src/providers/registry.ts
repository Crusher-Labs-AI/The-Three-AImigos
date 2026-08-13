import type { ProviderId } from "../config/schema.js";
import type { ProviderAdapter } from "./types.js";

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
