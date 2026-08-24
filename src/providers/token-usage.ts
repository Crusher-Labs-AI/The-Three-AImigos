import { z } from "zod";

const ProviderTokenCoverageSchema = z.object({
  completeInvocations: z.number().int().nonnegative(),
  totalInvocations: z.number().int().positive()
}).strict().superRefine((coverage, context) => {
  if (coverage.completeInvocations > coverage.totalInvocations) {
    context.addIssue({
      code: "custom",
      path: ["completeInvocations"],
      message: "Complete invocation coverage cannot exceed total invocations"
    });
  }
});

export const ProviderTokenUsageSchema = z.object({
  inputTokens: z.number().int().nonnegative().optional(),
  cachedInputTokens: z.number().int().nonnegative().optional(),
  outputTokens: z.number().int().nonnegative().optional(),
  totalTokens: z.number().int().nonnegative().optional(),
  reporting: z.enum(["exact", "partial-estimate", "not-reported"]),
  coverage: ProviderTokenCoverageSchema.optional()
}).strict().superRefine((usage, context) => {
  const counts = [usage.inputTokens, usage.cachedInputTokens, usage.outputTokens, usage.totalTokens];
  const hasCounts = counts.some(count => count !== undefined);
  if (usage.reporting === "not-reported" && hasCounts) {
    context.addIssue({
      code: "custom",
      path: ["reporting"],
      message: "Not-reported usage cannot include token counts"
    });
  }
  if (usage.reporting !== "not-reported" && !hasCounts) {
    context.addIssue({
      code: "custom",
      path: ["reporting"],
      message: "Reported usage requires at least one token count"
    });
  }
  if (
    usage.coverage !== undefined
    && usage.reporting !== "not-reported"
    && usage.coverage.completeInvocations !== usage.coverage.totalInvocations
  ) {
    context.addIssue({
      code: "custom",
      path: ["coverage"],
      message: "Reported aggregate usage requires complete invocation coverage"
    });
  }
  if (
    usage.coverage !== undefined
    && usage.reporting !== "not-reported"
    && usage.totalTokens === undefined
    && (usage.inputTokens === undefined || usage.outputTokens === undefined)
  ) {
    context.addIssue({
      code: "custom",
      path: ["coverage"],
      message: "Complete invocation coverage requires a compatible total"
    });
  }
  if (
    usage.coverage !== undefined
    && usage.reporting === "not-reported"
    && usage.coverage.completeInvocations === usage.coverage.totalInvocations
  ) {
    context.addIssue({
      code: "custom",
      path: ["coverage"],
      message: "Not-reported usage cannot claim complete invocation coverage"
    });
  }
  if (usage.totalTokens !== undefined && usage.inputTokens !== undefined && usage.totalTokens < usage.inputTokens) {
    context.addIssue({
      code: "custom",
      path: ["totalTokens"],
      message: "Total token count cannot be less than input token count"
    });
  }
  if (usage.totalTokens !== undefined && usage.outputTokens !== undefined && usage.totalTokens < usage.outputTokens) {
    context.addIssue({
      code: "custom",
      path: ["totalTokens"],
      message: "Total token count cannot be less than output token count"
    });
  }
  if (
    usage.totalTokens !== undefined
    && usage.inputTokens !== undefined
    && usage.outputTokens !== undefined
    && usage.totalTokens !== usage.inputTokens + usage.outputTokens
  ) {
    context.addIssue({
      code: "custom",
      path: ["totalTokens"],
      message: "Total token count must equal input plus output token counts"
    });
  }
});

export type ProviderTokenUsage = z.infer<typeof ProviderTokenUsageSchema>;

const countFields = ["inputTokens", "cachedInputTokens", "outputTokens"] as const;

export function aggregateProviderTokenUsage(values: readonly ProviderTokenUsage[]): ProviderTokenUsage {
  const usages = values.map(value => ProviderTokenUsageSchema.parse(value));
  if (usages.length === 0) return { reporting: "not-reported" };

  const coverage = usages.reduce((aggregate, usage) => {
    const total = usage.coverage?.totalInvocations ?? 1;
    const complete = usage.coverage?.completeInvocations ?? (
      usage.reporting !== "not-reported"
      && (usage.totalTokens !== undefined || (usage.inputTokens !== undefined && usage.outputTokens !== undefined))
        ? 1
        : 0
    );
    return {
      completeInvocations: aggregate.completeInvocations + complete,
      totalInvocations: aggregate.totalInvocations + total
    };
  }, { completeInvocations: 0, totalInvocations: 0 });

  if (coverage.completeInvocations !== coverage.totalInvocations) {
    return ProviderTokenUsageSchema.parse({ reporting: "not-reported", coverage });
  }

  const aggregate: Partial<Record<(typeof countFields)[number], number>> = {};
  for (const field of countFields) {
    const reported = usages.map(usage => usage[field]);
    if (reported.every((count): count is number => count !== undefined)) {
      aggregate[field] = reported.reduce((total, count) => total + count, 0);
    }
  }

  const totals = usages.map(usage => {
    if (usage.totalTokens !== undefined) return usage.totalTokens;
    if (usage.inputTokens !== undefined && usage.outputTokens !== undefined) {
      return usage.inputTokens + usage.outputTokens;
    }
    return undefined;
  });
  const completeTotals = totals.filter((total): total is number => total !== undefined);

  const reporting = usages.every(usage => usage.reporting === "exact")
    ? "exact"
    : "partial-estimate";
  return ProviderTokenUsageSchema.parse({
    ...aggregate,
    totalTokens: completeTotals.reduce((total, count) => total + count, 0),
    reporting,
    coverage
  });
}

function readCount(record: Record<string, unknown>, key: string): number | undefined | null {
  if (!Object.prototype.hasOwnProperty.call(record, key)) return undefined;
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
  const normalized = ProviderTokenUsageSchema.safeParse({
    ...(inputTokens === undefined ? {} : { inputTokens }),
    ...(cached === undefined ? {} : { cachedInputTokens: cached }),
    ...(outputTokens === undefined ? {} : { outputTokens }),
    ...(totalTokens === undefined ? {} : { totalTokens }),
    reporting: "exact"
  });
  return normalized.success ? normalized.data : undefined;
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
