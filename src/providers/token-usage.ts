import { z } from "zod";

export const ProviderTokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  cachedInputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
  reporting: z.enum(["exact", "partial-estimate", "not-reported"])
}).strict();

export type ProviderTokenUsage = z.infer<typeof ProviderTokenUsageSchema>;

function readCount(record: Record<string, unknown>, key: string): number | undefined | null {
  const value = record[key];
  if (value === undefined) return undefined;
  return typeof value === "number" && Number.isFinite(value) && Number.isInteger(value) && value >= 0 ? value : null;
}

export function parseTokenUsage(value: unknown): ProviderTokenUsage | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const inputTokens = readCount(record, "input_tokens");
  const cachedInputTokens = readCount(record, "cached_input_tokens");
  const cacheReadInputTokens = readCount(record, "cache_read_input_tokens");
  const outputTokens = readCount(record, "output_tokens");
  const totalTokens = readCount(record, "total_tokens");
  if (inputTokens === null || cachedInputTokens === null || cacheReadInputTokens === null || outputTokens === null || totalTokens === null) return undefined;
  if (cachedInputTokens !== undefined && cacheReadInputTokens !== undefined && cachedInputTokens !== cacheReadInputTokens) return undefined;
  if (inputTokens !== undefined && outputTokens !== undefined && totalTokens !== undefined && totalTokens !== inputTokens + outputTokens) return undefined;
  const cached = cachedInputTokens ?? cacheReadInputTokens;
  if (inputTokens === undefined && cached === undefined && outputTokens === undefined && totalTokens === undefined) return undefined;
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(cached === undefined ? {} : { cachedInputTokens: cached }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
    reporting: "exact"
  };
}

function visibleTextTokens(value: string): number | undefined {
  const characters = Array.from(value).length;
  return characters === 0 ? undefined : Math.ceil(characters / 4);
}

export function estimateVisibleTextUsage(prompt: string, output: string): ProviderTokenUsage {
  const inputTokens = visibleTextTokens(prompt);
  const outputTokens = visibleTextTokens(output);
  if (inputTokens === undefined && outputTokens === undefined) return { reporting: "not-reported" };
  return {
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    totalTokens: (inputTokens ?? 0) + (outputTokens ?? 0),
    reporting: "partial-estimate"
  };
}
