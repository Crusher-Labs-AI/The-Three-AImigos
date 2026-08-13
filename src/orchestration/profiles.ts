import type { RoleId } from "../config/schema.js";
import type { WorkflowRequest } from "./contracts.js";

export type WorkflowPlan =
  | { profile: "focused"; selectedRole: RoleId }
  | { profile: "standard"; includeVisionary: boolean; requiresAudit: boolean }
  | { profile: "full-council"; analysisRoles: readonly ["architect", "auditor", "visionary"]; requiresAudit: true };

export class WorkflowPolicyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WorkflowPolicyError";
  }
}

export function createWorkflowPlan(request: WorkflowRequest): WorkflowPlan {
  if (request.config.profile === "focused") {
    if (request.focusedRole === undefined) throw new WorkflowPolicyError("Focused workflow requires a role");
    return { profile: "focused", selectedRole: request.focusedRole };
  }
  if (request.config.profile === "standard") {
    return {
      profile: "standard",
      includeVisionary: request.capabilityNeeds.length > 0,
      requiresAudit: request.materialDeliverable
    };
  }
  if (!request.config.allowFullCouncil) {
    throw new WorkflowPolicyError("Full Council is not enabled in project configuration");
  }
  return {
    profile: "full-council",
    analysisRoles: ["architect", "auditor", "visionary"],
    requiresAudit: true
  };
}
