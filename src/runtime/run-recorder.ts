import { randomUUID } from "node:crypto";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { basename, dirname, isAbsolute, join } from "node:path";
import { isProxy } from "node:util/types";
import { z } from "zod";

import { runsPath } from "../config/paths.js";
import {
  ProviderIdSchema,
  RoleIdSchema
} from "../config/schema.js";
import {
  AuditorVerdictSchema,
  WorkflowPhaseSchema,
  WorkflowStateSchema,
  type WorkflowState
} from "../orchestration/contracts.js";
import { ProviderDiagnosticCodeSchema } from "../providers/diagnostics.js";
import { ProviderTokenUsageSchema } from "../providers/token-usage.js";
import { redactSensitiveText } from "./redact.js";

const RetentionSchema = z.enum(["none", "summary", "full"]);
const RunIdSchema = z.string()
  .min(1)
  .max(128)
  .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
  .refine(value => value !== "." && value !== "..")
  .refine(value => !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/iu.test(value));
const TimestampSchema = z.iso.datetime();
const MAX_ROLE_RECORDS = 1_000;
const MAX_DIAGNOSTIC_RECORDS = 100;
const MAX_FILE_PATHS = 10_000;
const MAX_FULL_RECORD_ARRAY = 10_000;
const MAX_FULL_RECORD_KEYS = 10_000;
const MAX_FULL_RECORD_STRING = 1_000_000;
const redacted = "[REDACTED]";

function hasControlCharacters(value: string): boolean {
  for (const character of value) {
    const codePoint = character.codePointAt(0);
    if (codePoint !== undefined && (codePoint <= 0x1f || codePoint === 0x7f)) return true;
  }
  return false;
}

function isPortableAbsolutePath(value: string): boolean {
  return isAbsolute(value) || /^[A-Za-z]:[\\/]/u.test(value) || /^\\\\/u.test(value);
}

const SafeTextSchema = z.string().trim().min(1).max(512).refine(value => !hasControlCharacters(value));
const RelativeFilePathSchema = z.string()
  .trim()
  .min(1)
  .max(4_096)
  .refine(value => !isPortableAbsolutePath(value), "File paths must be relative")
  .refine(value => !value.split(/[\\/]+/u).includes(".."), "File paths cannot traverse outside the project")
  .refine(value => !hasControlCharacters(value), "File paths cannot contain control characters");

export const RunRoleRecordSchema = z.object({
  role: RoleIdSchema,
  provider: ProviderIdSchema,
  model: SafeTextSchema,
  availability: z.enum(["verified", "known"])
}).strict();

export const RunDiagnosticRecordSchema = z.object({
  role: RoleIdSchema,
  provider: ProviderIdSchema,
  model: SafeTextSchema,
  phase: WorkflowPhaseSchema,
  state: z.enum([
    "failed",
    "timed-out",
    "malformed-response",
    "canceled",
    "unsupported-command-surface",
    "permission-denied"
  ]),
  code: ProviderDiagnosticCodeSchema
}).strict();

export const RunErrorCategorySchema = z.enum([
  "provider-failure",
  "timeout",
  "canceled",
  "malformed-response",
  "unsupported-command-surface",
  "permission-denied",
  "invalid-request",
  "blocked",
  "user-decision-required"
]);

type RunErrorCategory = z.infer<typeof RunErrorCategorySchema>;

function expectedErrorCategory(state: WorkflowState): RunErrorCategory | null {
  switch (state) {
    case "completed": return null;
    case "failed": return "provider-failure";
    case "timed-out": return "timeout";
    case "canceled": return "canceled";
    case "malformed-response": return "malformed-response";
    case "unsupported-command-surface": return "unsupported-command-surface";
    case "permission-denied": return "permission-denied";
    case "invalid-request": return "invalid-request";
    case "blocked": return "blocked";
    case "user-decision-required": return "user-decision-required";
  }
}

export const RunSummaryRecordSchema = z.object({
  runId: RunIdSchema,
  startedAt: TimestampSchema,
  completedAt: TimestampSchema,
  profile: z.enum(["focused", "standard", "full-council"]),
  roles: z.array(RunRoleRecordSchema).max(MAX_ROLE_RECORDS),
  filePaths: z.array(RelativeFilePathSchema).max(MAX_FILE_PATHS),
  verdict: AuditorVerdictSchema.nullable(),
  state: WorkflowStateSchema,
  errorCategory: RunErrorCategorySchema.nullable(),
  usage: ProviderTokenUsageSchema.optional(),
  diagnostics: z.array(RunDiagnosticRecordSchema).max(MAX_DIAGNOSTIC_RECORDS).optional()
}).strict().superRefine((record, context) => {
  if (Date.parse(record.completedAt) < Date.parse(record.startedAt)) {
    context.addIssue({
      code: "custom",
      path: ["completedAt"],
      message: "Completion timestamp cannot precede start timestamp"
    });
  }
  if (record.errorCategory !== expectedErrorCategory(record.state)) {
    context.addIssue({
      code: "custom",
      path: ["errorCategory"],
      message: "Error category must match workflow state"
    });
  }
  if (
    (record.state === "blocked" && record.verdict !== "BLOCKED")
    || (record.state === "user-decision-required" && record.verdict !== "CHANGES_REQUIRED")
    || (record.verdict === "BLOCKED" && record.state !== "blocked")
    || (record.verdict === "CHANGES_REQUIRED" && record.state !== "user-decision-required")
    || (record.verdict === "APPROVED" && record.state !== "completed")
  ) {
    context.addIssue({
      code: "custom",
      path: ["verdict"],
      message: "Auditor verdict must match workflow state"
    });
  }
});

const FullRunConfirmationSchema = z.object({
  approved: z.literal(true),
  runId: RunIdSchema,
  confirmedAt: TimestampSchema
}).strict();

const JsonValueSchema = z.json();
type JsonValue = z.infer<typeof JsonValueSchema>;

export const FullRunRecordSchema = z.object({
  retention: z.literal("full"),
  summary: RunSummaryRecordSchema,
  confirmation: FullRunConfirmationSchema,
  content: JsonValueSchema
}).strict().superRefine((record, context) => {
  if (record.confirmation.runId !== record.summary.runId) {
    context.addIssue({
      code: "custom",
      path: ["confirmation", "runId"],
      message: "Full record confirmation must match the summary run"
    });
  }
  if (Date.parse(record.confirmation.confirmedAt) > Date.parse(record.summary.startedAt)) {
    context.addIssue({
      code: "custom",
      path: ["confirmation", "confirmedAt"],
      message: "Full record confirmation must be captured before the run begins"
    });
  }
});

export type RunSummaryRecord = z.infer<typeof RunSummaryRecordSchema>;
export type RunDiagnosticRecord = z.infer<typeof RunDiagnosticRecordSchema>;
export type FullRunRecord = z.infer<typeof FullRunRecordSchema>;

interface SummaryInput {
  retention: z.infer<typeof RetentionSchema>;
  record: RunSummaryRecord;
}

interface FullRunInput extends SummaryInput {
  confirmation?: z.infer<typeof FullRunConfirmationSchema>;
  content?: JsonValue;
}

function invalidInput(label: string): never {
  throw new TypeError(`${label} must be a plain data object, not an accessor or proxy`);
}

function plainObject(input: unknown, label: string): Record<string, unknown> {
  if (typeof input !== "object" || input === null || Array.isArray(input) || isProxy(input)) invalidInput(label);
  try {
    const prototype: object | null = Object.getPrototypeOf(input) as object | null;
    if (prototype !== Object.prototype && prototype !== null) invalidInput(label);
    return input as Record<string, unknown>;
  } catch {
    invalidInput(label);
  }
}

function dataProperty(source: Record<string, unknown>, key: string, label: string, required = true): unknown {
  let descriptor: PropertyDescriptor | undefined;
  try {
    descriptor = Object.getOwnPropertyDescriptor(source, key);
  } catch {
    invalidInput(label);
  }
  if (descriptor === undefined) {
    if (required) throw new TypeError(`${label} requires ${key}`);
    return undefined;
  }
  if (!("value" in descriptor)) invalidInput(label);
  return descriptor.value;
}

function requireOnlyFields(source: Record<string, unknown>, allowed: readonly string[], label: string): void {
  let keys: readonly PropertyKey[];
  try {
    keys = Reflect.ownKeys(source);
  } catch {
    invalidInput(label);
  }
  for (const key of keys) {
    if (typeof key !== "string" || !allowed.includes(key)) {
      throw new TypeError(`${label} contains an unknown field`);
    }
  }
}

function dataArray(input: unknown, label: string, maximum: number): unknown[] {
  if (typeof input !== "object" || input === null || isProxy(input) || !Array.isArray(input)) {
    throw new TypeError(`${label} must be a plain data array`);
  }
  const lengthDescriptor = Object.getOwnPropertyDescriptor(input, "length");
  if (lengthDescriptor === undefined || !("value" in lengthDescriptor) || typeof lengthDescriptor.value !== "number") {
    throw new TypeError(`${label} must have a data length`);
  }
  const length = lengthDescriptor.value;
  if (!Number.isSafeInteger(length) || length < 0 || length > maximum) {
    throw new TypeError(`${label} has an invalid length`);
  }
  const values: unknown[] = [];
  for (let index = 0; index < length; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(input, String(index));
    if (descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true) {
      throw new TypeError(`${label} must not contain holes or accessors`);
    }
    values.push(descriptor.value);
  }
  for (const key of Reflect.ownKeys(input)) {
    if (key === "length") continue;
    if (typeof key !== "string" || !/^(?:0|[1-9][0-9]*)$/u.test(key) || Number(key) >= length) {
      throw new TypeError(`${label} must not contain extra properties`);
    }
  }
  return values;
}

function constructRole(input: unknown): z.infer<typeof RunRoleRecordSchema> {
  const source = plainObject(input, "Run role");
  return RunRoleRecordSchema.parse({
    role: dataProperty(source, "role", "Run role"),
    provider: dataProperty(source, "provider", "Run role"),
    model: redactSensitiveText(SafeTextSchema.parse(dataProperty(source, "model", "Run role"))),
    availability: dataProperty(source, "availability", "Run role")
  });
}

function constructUsageCoverage(
  input: unknown
): { completeInvocations: unknown; totalInvocations: unknown } {
  const source = plainObject(input, "Run usage coverage");
  return {
    completeInvocations: dataProperty(source, "completeInvocations", "Run usage coverage"),
    totalInvocations: dataProperty(source, "totalInvocations", "Run usage coverage")
  };
}

function constructUsage(input: unknown): z.infer<typeof ProviderTokenUsageSchema> {
  const source = plainObject(input, "Run usage");
  const coverage = dataProperty(source, "coverage", "Run usage", false);
  return ProviderTokenUsageSchema.parse({
    inputTokens: dataProperty(source, "inputTokens", "Run usage", false),
    cachedInputTokens: dataProperty(source, "cachedInputTokens", "Run usage", false),
    outputTokens: dataProperty(source, "outputTokens", "Run usage", false),
    totalTokens: dataProperty(source, "totalTokens", "Run usage", false),
    reporting: dataProperty(source, "reporting", "Run usage"),
    ...(coverage === undefined ? {} : { coverage: constructUsageCoverage(coverage) })
  });
}

function constructDiagnostic(input: unknown): RunDiagnosticRecord {
  const source = plainObject(input, "Run diagnostic");
  requireOnlyFields(source, ["role", "provider", "model", "phase", "state", "code"], "Run diagnostic");
  return RunDiagnosticRecordSchema.parse({
    role: dataProperty(source, "role", "Run diagnostic"),
    provider: dataProperty(source, "provider", "Run diagnostic"),
    model: redactSensitiveText(SafeTextSchema.parse(dataProperty(source, "model", "Run diagnostic"))),
    phase: dataProperty(source, "phase", "Run diagnostic"),
    state: dataProperty(source, "state", "Run diagnostic"),
    code: dataProperty(source, "code", "Run diagnostic")
  });
}

const diagnosticRoleOrder = { architect: 0, auditor: 1, visionary: 2 } as const;

function compareDiagnostics(left: RunDiagnosticRecord, right: RunDiagnosticRecord): number {
  return diagnosticRoleOrder[left.role] - diagnosticRoleOrder[right.role]
    || left.phase.localeCompare(right.phase)
    || left.state.localeCompare(right.state)
    || left.code.localeCompare(right.code);
}

function constructSummary(input: unknown): SummaryInput {
  const source = plainObject(input, "Run summary");
  const roles = dataArray(dataProperty(source, "roles", "Run summary"), "Run roles", MAX_ROLE_RECORDS)
    .map(constructRole);
  const filePaths = dataArray(dataProperty(source, "filePaths", "Run summary"), "Run file paths", MAX_FILE_PATHS)
    .map(path => RelativeFilePathSchema.parse(redactSensitiveText(RelativeFilePathSchema.parse(path))));
  const usageInput = dataProperty(source, "usage", "Run summary", false);
  const diagnosticsInput = dataProperty(source, "diagnostics", "Run summary", false);
  const diagnostics = diagnosticsInput === undefined || !Array.isArray(diagnosticsInput)
    ? undefined
    : dataArray(diagnosticsInput, "Run diagnostics", MAX_DIAGNOSTIC_RECORDS)
      .map(constructDiagnostic)
      .sort(compareDiagnostics);
  const record = RunSummaryRecordSchema.parse({
    runId: dataProperty(source, "runId", "Run summary"),
    startedAt: dataProperty(source, "startedAt", "Run summary"),
    completedAt: dataProperty(source, "completedAt", "Run summary"),
    profile: dataProperty(source, "profile", "Run summary"),
    roles,
    filePaths,
    verdict: dataProperty(source, "verdict", "Run summary"),
    state: dataProperty(source, "state", "Run summary"),
    errorCategory: dataProperty(source, "errorCategory", "Run summary"),
    ...(usageInput === undefined ? {} : { usage: constructUsage(usageInput) }),
    ...(diagnostics === undefined ? {} : { diagnostics })
  });
  return { retention: RetentionSchema.parse(dataProperty(source, "retention", "Run summary")), record };
}

function constructConfirmation(input: unknown): z.infer<typeof FullRunConfirmationSchema> {
  const source = plainObject(input, "Full record confirmation");
  requireOnlyFields(source, ["approved", "runId", "confirmedAt"], "Full record confirmation");
  return FullRunConfirmationSchema.parse({
    approved: dataProperty(source, "approved", "Full record confirmation"),
    runId: dataProperty(source, "runId", "Full record confirmation"),
    confirmedAt: dataProperty(source, "confirmedAt", "Full record confirmation")
  });
}

function snapshotJson(input: unknown, ancestors = new WeakSet<object>()): JsonValue {
  if (input === null || typeof input === "boolean") return input;
  if (typeof input === "string") {
    if (input.length > MAX_FULL_RECORD_STRING) throw new TypeError("Full record strings are too large");
    return input;
  }
  if (typeof input === "number") {
    if (!Number.isFinite(input)) throw new TypeError("Full record numbers must be finite");
    return input;
  }
  if (typeof input !== "object" || isProxy(input)) throw new TypeError("Full record content must be JSON data");
  if (ancestors.has(input)) throw new TypeError("Full record content cannot be circular");
  ancestors.add(input);
  try {
    if (Array.isArray(input)) {
      return dataArray(input, "Full record content", MAX_FULL_RECORD_ARRAY)
        .map(value => snapshotJson(value, ancestors));
    }
    const source = plainObject(input, "Full record content");
    const keys = Reflect.ownKeys(source);
    if (keys.length > MAX_FULL_RECORD_KEYS) throw new TypeError("Full record content has too many fields");
    const copy: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
    for (const key of keys) {
      if (typeof key !== "string") throw new TypeError("Full record content must use string keys");
      const descriptor = Object.getOwnPropertyDescriptor(source, key);
      if (descriptor === undefined || !("value" in descriptor) || descriptor.enumerable !== true) {
        throw new TypeError("Full record content must not contain accessors");
      }
      Object.defineProperty(copy, key, {
        value: snapshotJson(descriptor.value, ancestors),
        enumerable: true,
        writable: true,
        configurable: true
      });
    }
    return copy;
  } finally {
    ancestors.delete(input);
  }
}

function isSensitiveContentKey(key: string | undefined): boolean {
  if (key === undefined) return false;
  const normalized = key.replace(/[^A-Za-z0-9]/gu, "").toLocaleLowerCase();
  return [
    "authorization", "proxyauthorization", "cookie", "setcookie", "password", "pwd",
    "key", "account", "email", "organization", "organizationid", "org", "orgid",
    "user", "userid", "workspace", "workspaceid", "tenant", "tenantid", "team", "teamid"
  ].includes(normalized)
    || normalized.endsWith("apikey")
    || normalized.endsWith("token")
    || normalized.endsWith("secret")
    || normalized.endsWith("credential");
}

function redactJson(value: JsonValue, key?: string): JsonValue {
  if (isSensitiveContentKey(key)) return redacted;
  if (typeof value === "string") return redactSensitiveText(value);
  if (Array.isArray(value)) return value.map(item => redactJson(item));
  if (typeof value === "object" && value !== null) {
    const redactedObject: Record<string, JsonValue> = Object.create(null) as Record<string, JsonValue>;
    for (const [nestedKey, nestedValue] of Object.entries(value)) {
      Object.defineProperty(redactedObject, nestedKey, {
        value: redactJson(nestedValue, nestedKey),
        enumerable: true,
        writable: true,
        configurable: true
      });
    }
    return redactedObject;
  }
  return value;
}

function constructFullRun(input: unknown): FullRunInput {
  const source = plainObject(input, "Full run record");
  requireOnlyFields(source, ["retention", "summary", "confirmation", "content"], "Full run record");
  const retention = RetentionSchema.parse(dataProperty(source, "retention", "Full run record"));
  const summary = constructSummary(dataProperty(source, "summary", "Full run record"));
  if (retention !== summary.retention) throw new Error("Full record retention must match summary retention");
  const content = dataProperty(source, "content", "Full run record");
  if (retention !== "full") return { ...summary, retention };

  const confirmation = constructConfirmation(dataProperty(source, "confirmation", "Full run record"));
  if (confirmation.runId !== summary.record.runId) {
    throw new Error("Explicit confirmation for this run is required for full retention");
  }
  if (Date.parse(confirmation.confirmedAt) > Date.parse(summary.record.startedAt)) {
    throw new Error("Full record confirmation must be captured before the run begins");
  }
  return { ...summary, retention, confirmation, content: redactJson(snapshotJson(content)) };
}

async function writeJsonAtomically(path: string, value: unknown): Promise<void> {
  const directory = dirname(path);
  const temporaryPath = join(directory, `.${basename(path)}.${randomUUID()}.tmp`);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await writeFile(temporaryPath, "", { encoding: "utf8", mode: 0o600, flag: "wx" });
  try {
    await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "w"
    });
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

function summaryPath(root: string, runId: string): string {
  return join(runsPath(root), `${runId}.summary.json`);
}

function fullPath(root: string, runId: string): string {
  return join(runsPath(root), `${runId}.full.json`);
}

async function publishSummary(root: string, summary: SummaryInput): Promise<void> {
  if (summary.retention === "none") return;
  await writeJsonAtomically(summaryPath(root, summary.record.runId), summary.record);
}

export async function recordRunSummary(root: string, summary: unknown): Promise<void> {
  await publishSummary(root, constructSummary(summary));
}

export async function recordFullRun(root: string, record: unknown): Promise<void> {
  const fullRun = constructFullRun(record);
  await publishSummary(root, fullRun);
  if (fullRun.retention !== "full" || fullRun.confirmation === undefined || fullRun.content === undefined) return;
  const fullRecord: FullRunRecord = {
    retention: "full",
    summary: fullRun.record,
    confirmation: fullRun.confirmation,
    content: fullRun.content
  };
  await writeJsonAtomically(fullPath(root, fullRun.record.runId), fullRecord);
}
