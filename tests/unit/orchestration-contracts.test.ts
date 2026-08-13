import { describe, expect, it } from "vitest";

import {
  RoleRequestSchema,
  WorkflowResultSchema
} from "../../src/orchestration/contracts.js";

const base = {
  runId: "run-contract",
  objective: "Deliver the requested change",
  acceptanceCriteria: ["Tests pass"],
  projectRoot: "C:/project",
  permittedPaths: ["C:/project"],
  context: { wholeRepository: true, entries: [], priorDecisions: [] },
  expectedResponseFields: ["result" as const],
  deadlineMs: null,
  retryBudget: 0
};

describe("orchestration contracts", () => {
  it("rejects write or terminal authority outside Architect execution and correction", () => {
    expect(RoleRequestSchema.safeParse({
      ...base,
      role: "visionary",
      phase: "analysis",
      allowedOperations: ["read", "write"]
    }).success).toBe(false);
    expect(RoleRequestSchema.safeParse({
      ...base,
      role: "auditor",
      phase: "review",
      allowedOperations: ["read", "terminal"]
    }).success).toBe(false);
    expect(RoleRequestSchema.safeParse({
      ...base,
      role: "architect",
      phase: "analysis",
      allowedOperations: ["read", "write", "terminal"]
    }).success).toBe(false);
    expect(RoleRequestSchema.safeParse({
      ...base,
      role: "architect",
      phase: "execution",
      allowedOperations: ["read", "write", "terminal"]
    }).success).toBe(true);
  });

  it("does not accept a completed workflow without a normalized response", () => {
    expect(WorkflowResultSchema.safeParse({
      runId: "run-empty",
      profile: "standard",
      state: "completed",
      auditRounds: 0,
      responses: [],
      disagreements: [],
      providerCalls: [],
      recovery: []
    }).success).toBe(false);
  });

  it("reserves coordinator handoffs for Architect execution and correction", () => {
    const handoff = {
      source: "auditor",
      entries: [{
        sourceRole: "auditor",
        result: "Repair the boundary",
        risks: ["Regression risk"],
        nextAction: "Add the check",
        verification: ["npm test"]
      }]
    };
    expect(RoleRequestSchema.safeParse({
      ...base,
      role: "auditor",
      phase: "review",
      allowedOperations: ["read"],
      handoff
    }).success).toBe(false);
    expect(RoleRequestSchema.safeParse({
      ...base,
      role: "visionary",
      phase: "analysis",
      allowedOperations: ["read"],
      handoff
    }).success).toBe(false);
  });
});
