import { z } from "zod";
import { ProviderIdSchema, type ProviderId, type RoleId } from "../config/schema.js";
import type { ProcessRequest, ProcessResult } from "../runtime/process-runner.js";
import type { ProviderDiagnosticCode } from "./diagnostics.js";
import type { ProviderTokenUsage } from "./token-usage.js";

export type { ProviderId, RoleId } from "../config/schema.js";

export type ModelAvailability = "verified" | "known" | "unavailable" | "deprecated";
export type ProviderAuthentication = "authenticated" | "unauthenticated" | "unknown";
export const recoveryStates = [
  "install-provider",
  "authenticate",
  "retry",
  "choose-model",
  "reconfigure-role",
  "reconfigure-google-backend",
  "continue-without-role",
  "stop"
] as const;
export type RecoveryState = (typeof recoveryStates)[number];

export type ProviderProcessRunner = (request: ProcessRequest) => Promise<ProcessResult>;

export interface ProviderContext {
  cwd: string;
  runProcess: ProviderProcessRunner;
  environment?: Readonly<Record<string, string>>;
}

export interface ProviderStatus {
  provider: ProviderId;
  installed: boolean;
  auth: ProviderAuthentication;
  version?: string;
  recovery: readonly RecoveryState[];
  health?: "healthy" | "unavailable" | "optional-unavailable";
}

export const ProviderStatusSchema = z.object({
  provider: ProviderIdSchema,
  installed: z.boolean(),
  auth: z.enum(["authenticated", "unauthenticated", "unknown"]),
  version: z.string().optional(),
  recovery: z.array(z.enum(recoveryStates)),
  health: z.enum(["healthy", "unavailable", "optional-unavailable"]).optional()
}).strict();

export interface ModelDescriptor {
  provider: ProviderId;
  id: string;
  displayName: string;
  availability: ModelAvailability;
  capabilities: readonly string[];
}

export interface ModelAccess {
  modelId: string;
  availability: ModelAvailability;
  recovery: readonly RecoveryState[];
}

export interface ValidationOptions {
  allowBillableProbe: boolean;
  context: ProviderContext;
}

export interface ProviderInvocation {
  role: RoleId;
  modelId: string;
  cwd: string;
  prompt: string;
  outputSchema?: string;
  timeoutMs: number;
  readOnly: boolean;
  environment?: Readonly<Record<string, string>>;
  cancelSignal?: AbortSignal;
}

export type ProviderInvocationState = "completed" | "failed" | "timed-out" | "malformed-response" | "canceled" | "unsupported-command-surface";

export interface ProviderInvocationResult {
  provider: ProviderId;
  role: RoleId;
  modelId: string;
  observedModelId?: string;
  state: ProviderInvocationState;
  output?: string;
  usage?: ProviderTokenUsage;
  diagnostics?: ProviderDiagnosticCode;
  recovery: readonly RecoveryState[];
}

export interface ProviderAdapter {
  readonly id: ProviderId;
  readonly displayName: string;
  detect(context: ProviderContext): Promise<ProviderStatus>;
  discoverModels(context: ProviderContext): Promise<ModelDescriptor[]>;
  validateModel(modelId: string, options: ValidationOptions): Promise<ModelAccess>;
  invoke(request: ProviderInvocation): Promise<ProviderInvocationResult>;
}
