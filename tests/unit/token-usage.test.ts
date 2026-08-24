import { describe, expect, it } from "vitest";

import {
  aggregateProviderTokenUsage,
  ProviderTokenUsageSchema,
  estimateVisibleTextUsage,
  parseTokenUsage
} from "../../src/providers/token-usage.js";

const acceptedTokenAliases = [
  "input_tokens",
  "cached_input_tokens",
  "cache_read_input_tokens",
  "output_tokens",
  "total_tokens"
] as const;

function withObjectPrototypeProperty<T>(name: string, value: unknown, action: () => T): T {
  const previous = Object.getOwnPropertyDescriptor(Object.prototype, name);
  Object.defineProperty(Object.prototype, name, { configurable: true, writable: true, value });
  try {
    return action();
  } finally {
    if (previous === undefined) Reflect.deleteProperty(Object.prototype, name);
    else Object.defineProperty(Object.prototype, name, previous);
  }
}

describe("provider token usage", () => {
  it("normalizes known exact structured token counts", () => {
    expect(parseTokenUsage({ input_tokens: 10, cached_input_tokens: 3, output_tokens: 4, total_tokens: 14 })).toEqual({
      inputTokens: 10,
      cachedInputTokens: 3,
      outputTokens: 4,
      totalTokens: 14,
      reporting: "exact"
    });
  });

  it.each([
    ["input_tokens", "inputTokens"],
    ["cached_input_tokens", "cachedInputTokens"],
    ["cache_read_input_tokens", "cachedInputTokens"],
    ["output_tokens", "outputTokens"],
    ["total_tokens", "totalTokens"]
  ] as const)("accepts an owned zero-valued %s counter", (alias, normalizedField) => {
    expect(parseTokenUsage({ [alias]: 0 })).toEqual({
      [normalizedField]: 0,
      reporting: "exact"
    });
  });

  it.each(acceptedTokenAliases)("ignores an inherited-only %s counter and restores its prototype descriptor", alias => {
    const previous = Object.getOwnPropertyDescriptor(Object.prototype, alias);

    const usage = withObjectPrototypeProperty(alias, 0, () => parseTokenUsage({}));

    expect(usage).toBeUndefined();
    expect(Object.getOwnPropertyDescriptor(Object.prototype, alias)).toEqual(previous);
  });

  it.each([
    ["cached_input_tokens", "cache_read_input_tokens"],
    ["cache_read_input_tokens", "cached_input_tokens"]
  ] as const)("uses owned %s instead of an inherited %s alias", (ownedAlias, inheritedAlias) => {
    const usage = withObjectPrototypeProperty(inheritedAlias, 9, () => parseTokenUsage({ [ownedAlias]: 0 }));

    expect(usage).toEqual({ cachedInputTokens: 0, reporting: "exact" });
  });

  it.each(acceptedTokenAliases)("rejects a malformed owned %s counter even when its prototype value is valid", alias => {
    const usage = withObjectPrototypeProperty(alias, 0, () => parseTokenUsage({ [alias]: -1 }));

    expect(usage).toBeUndefined();
  });

  it("preserves the owned cached alias agreement rule", () => {
    expect(parseTokenUsage({ cached_input_tokens: 3, cache_read_input_tokens: 3 })).toEqual({
      cachedInputTokens: 3,
      reporting: "exact"
    });
    expect(parseTokenUsage({ cached_input_tokens: 3, cache_read_input_tokens: 4 })).toBeUndefined();
  });

  it("ignores unknown owned usage fields without retaining their payload", () => {
    const marker = "must-not-leak";
    const usage = parseTokenUsage({ input_tokens: 0, future_usage: { marker } });

    expect(usage).toEqual({ inputTokens: 0, reporting: "exact" });
    expect(JSON.stringify(usage)).not.toContain(marker);
  });

  it.each([
    { input_tokens: -1 },
    { output_tokens: 1.5 },
    { total_tokens: Number.POSITIVE_INFINITY },
    { input_tokens: 10, total_tokens: 9 },
    { output_tokens: 4, total_tokens: 3 },
    { input_tokens: 10, output_tokens: 4, total_tokens: 13 },
    { input_tokens: 10, output_tokens: 4, total_tokens: 15 },
    { ignored_count: 14 }
  ])("rejects invalid or unsupported exact usage values: %o", value => {
    expect(parseTokenUsage(value)).toBeUndefined();
  });

  it("estimates only the visible prompt and final output", () => {
    expect(estimateVisibleTextUsage("abcd", "efghijkl")).toEqual({
      inputTokens: 1,
      outputTokens: 2,
      totalTokens: 3,
      reporting: "partial-estimate"
    });
  });

  it("does not represent unavailable usage as zero", () => {
    expect(estimateVisibleTextUsage("", "")).toEqual({ reporting: "not-reported" });
    expect(ProviderTokenUsageSchema.safeParse({ reporting: "not-reported" }).success).toBe(true);
  });

  it("does not claim exact aggregate coverage from partial exact components", () => {
    expect(aggregateProviderTokenUsage([{
      inputTokens: 10,
      reporting: "exact"
    }])).toEqual({
      reporting: "not-reported",
      coverage: {
        completeInvocations: 0,
        totalInvocations: 1
      }
    });
  });

  it("reports incomplete exact and unreported invocations without calling the undercount an estimate", () => {
    expect(aggregateProviderTokenUsage([
      {
        inputTokens: 10,
        outputTokens: 4,
        totalTokens: 14,
        reporting: "exact"
      },
      { reporting: "not-reported" }
    ])).toEqual({
      reporting: "not-reported",
      coverage: {
        completeInvocations: 1,
        totalInvocations: 2
      }
    });
  });

  it("labels complete exact and estimated invocation coverage as a partial estimate", () => {
    expect(aggregateProviderTokenUsage([
      {
        inputTokens: 10,
        outputTokens: 4,
        totalTokens: 14,
        reporting: "exact"
      },
      {
        inputTokens: 2,
        outputTokens: 3,
        totalTokens: 5,
        reporting: "partial-estimate"
      }
    ])).toEqual({
      inputTokens: 12,
      outputTokens: 7,
      totalTokens: 19,
      reporting: "partial-estimate",
      coverage: {
        completeInvocations: 2,
        totalInvocations: 2
      }
    });
  });

  it("rejects coverage metadata that contradicts the available invocation totals", () => {
    expect(ProviderTokenUsageSchema.safeParse({
      inputTokens: 10,
      reporting: "exact",
      coverage: {
        completeInvocations: 1,
        totalInvocations: 1
      }
    }).success).toBe(false);
    expect(ProviderTokenUsageSchema.safeParse({
      reporting: "not-reported",
      coverage: {
        completeInvocations: 1,
        totalInvocations: 1
      }
    }).success).toBe(false);
  });
});
