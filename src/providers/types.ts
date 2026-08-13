import type { ProviderId, RoleId } from "../config/schema.js";
import type { ProcessRequest, ProcessResult } from "../runtime/process-runner.js";

export type { ProviderId, RoleId } from "../config/schema.js";

export type ModelAvailability = "verified" | "known" | "unavailable" | "deprecated";
export type ProviderAuthentication = "authenticated" | "unauthenticated" | "unknown";
export type RecoveryState =
  | "install-provider"
  | "authenticate"
  | "retry"
  | "choose-model"
  | "reconfigure-role"
  | "continue-without-role"
  | "stop";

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
}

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
  timeoutMs: number;
  readOnly: boolean;
}

export type ProviderInvocationState = "completed" | "failed" | "timed-out" | "malformed-response" | "canceled";

export interface ProviderInvocationResult {
  provider: ProviderId;
  role: RoleId;
  modelId: string;
  state: ProviderInvocationState;
  output?: string;
  diagnostics?: string;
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
