import { describe, expect, it } from "vitest";

import {
  aggregateProviderTokenUsage,
  ProviderTokenUsageSchema,
  estimateVisibleTextUsage,
  parseTokenUsage
} from "../../src/providers/token-usage.js";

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
