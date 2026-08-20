import { describe, expect, it } from "vitest";

import { reasonedProbeOutcome } from "../../src/cli.js";

// Adversarial review reproduced a hostile adapter result verifying a model into saved project
// configuration: the probe path decided `availability === "verified"` on an unvalidated object
// while the models-refresh path validated the identical decision exactly. These pin the shared
// outcome function to the refresh path's standard.
describe("reasonedProbeOutcome", () => {
  const wellFormed = (modelId = "grok-4.6") => ({ modelId, availability: "verified", recovery: [] });

  it("verifies only the exact well-formed shape for the probed model", () => {
    expect(reasonedProbeOutcome(wellFormed(), "grok-4.6")).toBe(true);
  });

  it.each([
    ["a mismatched model id with a well-formed reason", { modelId: "some-other-model", availability: "verified", recovery: ["choose-model"] }, { verified: false, reason: "choose-model" }],
    ["a mismatched model id claiming full verification", { modelId: "some-other-model", availability: "verified", recovery: [] }, { verified: false }],
    ["extra keys alongside a verified availability", { ...wellFormed(), extra: 1 }, { verified: false }],
    ["a non-empty recovery list on a verified availability", { modelId: "grok-4.6", availability: "verified", recovery: ["retry"] }, { verified: false, reason: "retry" }],
    ["an unrecognized recovery state", { modelId: "grok-4.6", availability: "unavailable", recovery: ["become-verified"] }, { verified: false }],
    ["a null result", null, { verified: false }],
    ["an undefined result", undefined, { verified: false }],
    ["a string result", "verified", { verified: false }]
  ])("fails closed on %s", (_label, access, expected) => {
    expect(reasonedProbeOutcome(access, "grok-4.6")).toEqual(expected);
  });

  it("fails closed on a result inheriting verification through its prototype", () => {
    expect(reasonedProbeOutcome(Object.create(wellFormed()), "grok-4.6")).toEqual({ verified: false });
  });

  it("fails closed on accessor-backed availability without losing a well-formed reason", () => {
    const accessorBacked = { modelId: "grok-4.6", recovery: ["authenticate"] };
    Object.defineProperty(accessorBacked, "availability", { get: () => "verified", enumerable: true });
    expect(reasonedProbeOutcome(accessorBacked, "grok-4.6")).toEqual({ verified: false, reason: "authenticate" });
  });

  it("fails closed on a proxy result", () => {
    expect(reasonedProbeOutcome(new Proxy(wellFormed(), {}), "grok-4.6")).toEqual({ verified: false });
  });

  it("fails closed when reading the result throws", () => {
    const hostile = { modelId: "grok-4.6", availability: "unavailable" };
    Object.defineProperty(hostile, "recovery", { get: () => { throw new Error("hostile"); }, enumerable: true });
    expect(reasonedProbeOutcome(hostile, "grok-4.6")).toEqual({ verified: false });
  });

  it("preserves the reason from a well-formed unverified result", () => {
    expect(reasonedProbeOutcome({ modelId: "grok-4.6", availability: "unavailable", recovery: ["install-provider"] }, "grok-4.6"))
      .toEqual({ verified: false, reason: "install-provider" });
  });
});
