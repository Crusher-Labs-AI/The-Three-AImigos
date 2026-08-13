import { isProxy } from "node:util/types";

export interface ModelsRefreshResult { refreshed: number; verified: number; unavailable: number }
export interface ModelsDependencies { refresh(options: { allowProbe: boolean }): Promise<ModelsRefreshResult> }

export function validateModelsRefreshResult(value: unknown, options: { allowProbe: boolean }): ModelsRefreshResult {
  if (value === null || typeof value !== "object" || isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new Error("Invalid refresh result");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).sort().join("\0") !== ["refreshed", "unavailable", "verified"].sort().join("\0")) throw new Error("Invalid refresh result");
  const read = (key: keyof ModelsRefreshResult): number => {
    const descriptor = descriptors[key];
    if (descriptor === undefined || !("value" in descriptor) || !Number.isSafeInteger(descriptor.value) || descriptor.value < 0) throw new Error("Invalid refresh result");
    return descriptor.value as number;
  };
  const result = Object.freeze({ refreshed: read("refreshed"), verified: read("verified"), unavailable: read("unavailable") });
  if (result.verified + result.unavailable > result.refreshed
    || (!options.allowProbe && (result.verified !== 0 || result.unavailable !== 0))) throw new Error("Invalid refresh result");
  return result;
}

export const refreshModels = async (options: { allowProbe: boolean }, dependencies: ModelsDependencies): Promise<ModelsRefreshResult> => validateModelsRefreshResult(await dependencies.refresh({ allowProbe: options.allowProbe }), options);
