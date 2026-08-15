import { readFile, readdir } from "node:fs/promises";
import { join } from "node:path";

import { z } from "zod";

import { dashboardCurrentPath, runsPath } from "../config/paths.js";
import {
  ProjectConfigSchema,
  ProviderIdSchema,
  RoleAssignmentSchema,
  RoleIdSchema
} from "../config/schema.js";
import { loadProjectConfig } from "../config/store.js";
import { AuditorVerdictSchema, WorkflowStateSchema } from "../orchestration/contracts.js";
import { ProviderTokenUsageSchema } from "../providers/token-usage.js";
import { createDefaultProviderRegistry, type ProviderRegistry } from "../providers/registry.js";
import {
  ProviderStatusSchema,
  type ProviderContext
} from "../providers/types.js";
import { runProcess } from "../runtime/process-runner.js";
import { RunErrorCategorySchema, RunSummaryRecordSchema } from "../runtime/run-recorder.js";
import { DashboardSnapshotSchema } from "./contracts.js";
import { sanitizeDashboardDisplayText } from "./snapshot-store.js";

const MAX_JSON_BYTES = 1_048_576;
const MAX_HISTORY_ROWS = 100;

const DashboardHistoryRoleSchema = z.object({
  role: RoleIdSchema,
  provider: ProviderIdSchema,
  model: z.string().trim().min(1).max(512),
  availability: z.enum(["verified", "known"])
}).strict();

export const DashboardRunHistorySchema = z.object({
  runId: z.string().trim().min(1).max(128),
  startedAt: z.iso.datetime(),
  completedAt: z.iso.datetime(),
  profile: z.enum(["focused", "standard", "full-council"]),
  roles: z.array(DashboardHistoryRoleSchema).max(1_000),
  changedFileCount: z.number().int().nonnegative().max(10_000),
  verdict: AuditorVerdictSchema.nullable(),
  state: WorkflowStateSchema,
  errorCategory: RunErrorCategorySchema.nullable(),
  usage: ProviderTokenUsageSchema.optional()
}).strict();

export const DashboardSnapshotResponseSchema = z.object({
  schemaVersion: z.literal(1),
  snapshot: DashboardSnapshotSchema.nullable()
}).strict();

export const DashboardHistoryResponseSchema = z.object({
  schemaVersion: z.literal(1),
  runs: z.array(DashboardRunHistorySchema).max(MAX_HISTORY_ROWS)
}).strict();

export const DashboardProviderStateSchema = z.object({
  provider: ProviderIdSchema,
  status: z.enum(["authenticated", "installed", "verification-required", "unavailable"]),
  version: z.string().trim().min(1).max(512).optional()
}).strict();

export const DashboardProvidersResponseSchema = z.object({
  schemaVersion: z.literal(1),
  providers: z.array(DashboardProviderStateSchema).max(5)
}).strict();

const DashboardProjectConfigSchema = z.object({
  schemaVersion: z.literal(1),
  profile: z.enum(["focused", "standard", "full-council"]),
  roles: z.object({
    architect: RoleAssignmentSchema,
    auditor: RoleAssignmentSchema,
    visionary: RoleAssignmentSchema
  }).strict(),
  requireCrossProviderAuditor: z.boolean(),
  maxAuditRounds: z.number().int().min(0).max(2),
  retention: z.enum(["none", "summary", "full"]),
  allowFullCouncil: z.boolean()
}).strict();

export const DashboardConfigResponseSchema = z.object({
  schemaVersion: z.literal(1),
  config: DashboardProjectConfigSchema
}).strict();

export interface DashboardDataService {
  readSnapshot(): Promise<z.infer<typeof DashboardSnapshotResponseSchema>>;
  readHistory(): Promise<z.infer<typeof DashboardHistoryResponseSchema>>;
  readProviders(): Promise<z.infer<typeof DashboardProvidersResponseSchema>>;
  readConfig(): Promise<z.infer<typeof DashboardConfigResponseSchema>>;
}

export interface DashboardDataServiceOptions {
  root: string;
  registry?: ProviderRegistry;
  context?: ProviderContext;
}

function isMissingFile(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";
}

async function readBoundedJson(path: string): Promise<unknown> {
  const contents = await readFile(path, "utf8");
  if (Buffer.byteLength(contents, "utf8") > MAX_JSON_BYTES) {
    throw new Error("Dashboard data file exceeds the size limit");
  }
  return JSON.parse(contents) as unknown;
}

function sanitizeJsonValue(value: unknown): unknown {
  if (typeof value === "string") return sanitizeDashboardDisplayText(value, 512);
  if (Array.isArray(value)) return value.map(entry => sanitizeJsonValue(entry));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, sanitizeJsonValue(entry)]));
  }
  return value;
}

export function validateDashboardResponse<T>(schema: z.ZodType<T>, value: unknown): T {
  const validated = schema.parse(value);
  return schema.parse(sanitizeJsonValue(validated));
}

async function readSnapshot(root: string): Promise<z.infer<typeof DashboardSnapshotResponseSchema>> {
  try {
    const snapshot = DashboardSnapshotSchema.parse(await readBoundedJson(dashboardCurrentPath(root)));
    return validateDashboardResponse(DashboardSnapshotResponseSchema, { schemaVersion: 1, snapshot });
  } catch (error) {
    if (isMissingFile(error)) return { schemaVersion: 1, snapshot: null };
    throw error;
  }
}

async function readHistory(root: string): Promise<z.infer<typeof DashboardHistoryResponseSchema>> {
  let entries;
  try {
    entries = await readdir(runsPath(root), { withFileTypes: true });
  } catch (error) {
    if (isMissingFile(error)) return { schemaVersion: 1, runs: [] };
    throw error;
  }

  const summaries = await Promise.all(entries
    .filter(entry => entry.isFile() && entry.name.endsWith(".summary.json"))
    .map(async entry => {
      try {
        const summary = RunSummaryRecordSchema.parse(await readBoundedJson(join(runsPath(root), entry.name)));
        return DashboardRunHistorySchema.parse({
          runId: summary.runId,
          startedAt: summary.startedAt,
          completedAt: summary.completedAt,
          profile: summary.profile,
          roles: summary.roles,
          changedFileCount: summary.filePaths.length,
          verdict: summary.verdict,
          state: summary.state,
          errorCategory: summary.errorCategory,
          ...(summary.usage === undefined ? {} : { usage: summary.usage })
        });
      } catch {
        return null;
      }
    }));

  const runs = summaries
    .filter(summary => summary !== null)
    .sort((left, right) => right.completedAt.localeCompare(left.completedAt) || right.runId.localeCompare(left.runId))
    .slice(0, MAX_HISTORY_ROWS);
  return validateDashboardResponse(DashboardHistoryResponseSchema, { schemaVersion: 1, runs });
}

function providerDashboardStatus(installed: boolean, auth: "authenticated" | "unauthenticated" | "unknown") {
  if (!installed) return "unavailable" as const;
  if (auth === "authenticated") return "authenticated" as const;
  if (auth === "unknown") return "verification-required" as const;
  return "installed" as const;
}

async function readProviders(
  registry: ProviderRegistry,
  context: ProviderContext
): Promise<z.infer<typeof DashboardProvidersResponseSchema>> {
  const providers = await Promise.all(registry.all().map(async adapter => {
    try {
      const detected = ProviderStatusSchema.parse(await adapter.detect(context));
      if (detected.provider !== adapter.id) throw new Error("Provider detection returned the wrong provider");
      return {
        provider: adapter.id,
        status: providerDashboardStatus(detected.installed, detected.auth),
        ...(detected.version === undefined ? {} : { version: detected.version })
      };
    } catch {
      return { provider: adapter.id, status: "unavailable" as const };
    }
  }));
  return validateDashboardResponse(DashboardProvidersResponseSchema, { schemaVersion: 1, providers });
}

async function readConfig(root: string): Promise<z.infer<typeof DashboardConfigResponseSchema>> {
  const config = ProjectConfigSchema.parse(await loadProjectConfig(root));
  return validateDashboardResponse(DashboardConfigResponseSchema, { schemaVersion: 1, config });
}

export function createDashboardDataService(options: DashboardDataServiceOptions): DashboardDataService {
  const registry = options.registry ?? createDefaultProviderRegistry();
  const context = options.context ?? { cwd: options.root, runProcess };
  return {
    readSnapshot: () => readSnapshot(options.root),
    readHistory: () => readHistory(options.root),
    readProviders: () => readProviders(registry, context),
    readConfig: () => readConfig(options.root)
  };
}
