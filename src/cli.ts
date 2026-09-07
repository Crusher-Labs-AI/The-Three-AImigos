#!/usr/bin/env node
import { fileURLToPath } from "node:url";
import { dirname, join, resolve } from "node:path";
import { homedir, tmpdir } from "node:os";
import { realpathSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { CommanderError, Command, InvalidArgumentError } from "commander";
import { isProxy } from "node:util/types";
import { z } from "zod";
import packageJson from "../package.json" with { type: "json" };
import { runDoctor, type HealthDependencies, type HealthReport } from "./application/doctor.js";
import { runPrerequisites, sanitizePrerequisitesReport, type PrerequisitesReport } from "./application/prerequisites.js";
import { runStatus } from "./application/status.js";
import { refreshModels, validateModelsRefreshResult, type ModelsRefreshResult } from "./application/models.js";
import { refreshCatalog } from "./catalog/catalog.js";
import type { CatalogModel } from "./catalog/types.js";
import { officialModels } from "./catalog/official-models.js";
import { statePath } from "./config/paths.js";
import { MachineStateSchema } from "./config/schema.js";
import { loadProjectConfig } from "./config/store.js";
import { createDashboardObserver } from "./dashboard/snapshot-store.js";
import { runDashboardCommand } from "./dashboard/server.js";
import { createDefaultProviderRegistry, type ProviderRegistry } from "./providers/registry.js";
import type { ProviderAdapter, ProviderContext } from "./providers/types.js";
import { runProcess } from "./runtime/process-runner.js";
import { presentReport } from "./ui/presenter.js";
import { presentPrerequisites } from "./ui/prerequisites-presenter.js";
import { sanitizeHealthReport } from "./application/doctor.js";
import {
  ModelProbeDeclinedError,
  ModelVerificationError,
  modelProbeFailureReasons,
  ProjectAlreadyInitializedError,
  runInit,
  type ModelProbeFailureReason,
  type ModelProbeResult
} from "./application/init.js";
import {
  PROJECT_NOT_INITIALIZED_MESSAGE,
  ProjectNotInitializedError,
  runConfigure
} from "./application/configure.js";
import { createPromptWizardIO } from "./ui/wizard.js";
import {
  presentWorkflowDisclosure,
  presentWorkflowResult,
  runStart,
  StartRequestSchema,
  workflowExitCode,
  type StartRequest
} from "./application/start.js";
import { WorkflowResultSchema, type WorkflowResult } from "./orchestration/contracts.js";
import { hostIds, runInstall, type HostId, type InstallResult } from "./application/install.js";
import { runUninstall, type UninstallResult } from "./application/uninstall.js";

export interface CliServices {
  doctor(): Promise<HealthReport>;
  status(): Promise<HealthReport>;
  prerequisites?(): Promise<PrerequisitesReport>;
  refreshModels(options: { allowProbe: boolean }): Promise<ModelsRefreshResult>;
  init?(): Promise<void>;
  configure?(): Promise<void>;
  dashboard?(request: { port: number | undefined; openBrowser: boolean }): Promise<void>;
  start?(request: StartRequest): Promise<WorkflowResult>;
  install?(request: { hosts: HostId[]; dryRun: boolean }): Promise<InstallResult>;
  uninstall?(request: { dryRun: boolean; removeProjectConfig: boolean }): Promise<UninstallResult>;
}
export interface CliOptions { services: CliServices; writeOut(value: string): void; writeErr?(value: string): void; writeError?(value: string): void }
export interface ProviderAccessDependencies { registry?: ProviderRegistry; context?: ProviderContext; candidates?: readonly { provider: "anthropic" | "openai" | "google-gemini" | "xai"; id: string }[]; now?: () => string }

const providerAccessKeys = new Set(["registry", "context", "candidates", "now"]);

function snapshotProviderAccessDependencies(value: unknown): ProviderAccessDependencies {
  try {
    if (value === null || typeof value !== "object" || isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new Error();
    const descriptors = Object.getOwnPropertyDescriptors(value);
    const snapshot: ProviderAccessDependencies = {};
    for (const key of Reflect.ownKeys(descriptors)) {
      if (typeof key !== "string" || !providerAccessKeys.has(key)) throw new Error();
      const descriptor = descriptors[key];
      if (descriptor === undefined || !("value" in descriptor)) throw new Error();
      Object.defineProperty(snapshot, key, { value: descriptor.value, enumerable: true, writable: false, configurable: false });
    }
    return Object.freeze(snapshot);
  } catch {
    throw new Error("Invalid provider access dependencies");
  }
}

const candidateIdSchema = z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]*$/).refine(value => !value.includes("://"));
const observedAtSchema = z.iso.datetime({ offset: true }).transform(value => new Date(value).toISOString());
const providerIds = new Set(["anthropic", "openai", "google-gemini", "xai"]);

function snapshotCandidates(value: unknown): readonly { provider: "anthropic" | "openai" | "google-gemini" | "xai"; id: string }[] {
  try {
    if (!Array.isArray(value) || isProxy(value) || Object.getPrototypeOf(value) !== Array.prototype || value.length === 0) throw new Error("Invalid probe candidates");
  } catch { throw new Error("Invalid probe candidates"); }
  const snapshots: { provider: "anthropic" | "openai" | "google-gemini" | "xai"; id: string }[] = [];
  const seen = new Set<string>();
  for (let index = 0; index < value.length; index += 1) {
    let indexDescriptor: PropertyDescriptor | undefined;
    try { indexDescriptor = Object.getOwnPropertyDescriptor(value, String(index)); } catch { throw new Error("Invalid probe candidates"); }
    if (indexDescriptor === undefined || !("value" in indexDescriptor)) throw new Error("Invalid probe candidates");
    const candidate: unknown = indexDescriptor.value;
    let descriptors: PropertyDescriptorMap;
    try {
      if (candidate === null || typeof candidate !== "object" || isProxy(candidate) || Object.getPrototypeOf(candidate) !== Object.prototype) throw new Error();
      descriptors = Object.getOwnPropertyDescriptors(candidate);
    } catch { throw new Error("Invalid probe candidate"); }
    if (Reflect.ownKeys(descriptors).sort().join("\0") !== ["id", "provider"].sort().join("\0")) throw new Error("Invalid probe candidate");
    const providerDescriptor = descriptors.provider;
    const idDescriptor = descriptors.id;
    if (providerDescriptor === undefined || !("value" in providerDescriptor) || !providerIds.has(providerDescriptor.value as string)
      || idDescriptor === undefined || !("value" in idDescriptor)) throw new Error("Invalid probe candidate");
    const parsedId = candidateIdSchema.safeParse(idDescriptor.value);
    if (!parsedId.success) throw new Error("Invalid probe candidate");
    const provider = providerDescriptor.value as (typeof snapshots)[number]["provider"];
    const key = `${provider}\0${parsedId.data}`;
    if (seen.has(key)) throw new Error("Duplicate probe candidate");
    seen.add(key);
    snapshots.push(Object.freeze({ provider, id: parsedId.data }));
  }
  return Object.freeze(snapshots);
}

// Turns an untrusted ModelAccess into a probe outcome. Verification demands the same exact
// shape the models-refresh path demands -- data properties only, no proxy, no foreign
// prototype, the probed model id, an empty recovery list -- so a hostile or buggy adapter
// result cannot verify a model here that refresh would classify unavailable. Anything short of
// that is unverified, carrying a recovery reason only when a well-formed one is present.
export function reasonedProbeOutcome(access: unknown, modelId: string): ModelProbeResult {
  if (exactModelValidationSuccess(access, modelId)) return true;
  try {
    if (access !== null && typeof access === "object" && !isProxy(access)) {
      const descriptor = Object.getOwnPropertyDescriptor(access, "recovery");
      const recovery: unknown = descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
      if (Array.isArray(recovery) && !isProxy(recovery)) {
        const firstDescriptor = Object.getOwnPropertyDescriptor(recovery, "0");
        const first: unknown = firstDescriptor !== undefined && "value" in firstDescriptor ? firstDescriptor.value : undefined;
        if (typeof first === "string" && (modelProbeFailureReasons as readonly string[]).includes(first)) {
          return { verified: false, reason: first as ModelProbeFailureReason };
        }
      }
    }
  } catch { /* a hostile result is an unverified result */ }
  return { verified: false };
}

function exactModelValidationSuccess(value: unknown, modelId: string): boolean {
  if (value === null || typeof value !== "object" || isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) return false;
  let descriptors: PropertyDescriptorMap;
  try { descriptors = Object.getOwnPropertyDescriptors(value); } catch { return false; }
  const keys = Reflect.ownKeys(descriptors).sort().join("\0");
  const requiredKeys = ["availability", "modelId", "recovery"].sort().join("\0");
  if (keys !== requiredKeys) return false;
  const data = (key: string): unknown => {
    const descriptor = descriptors[key];
    return descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
  };
  const recovery = data("recovery");
  if (!Array.isArray(recovery) || isProxy(recovery) || Object.getPrototypeOf(recovery) !== Array.prototype || recovery.length !== 0 || Reflect.ownKeys(recovery).some(key => key !== "length")) return false;
  return data("modelId") === modelId && data("availability") === "verified";
}

function snapshotProbeContext(value: unknown): ProviderContext {
  if (value === null || typeof value !== "object" || isProxy(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new Error("Invalid provider context");
  const descriptors = Object.getOwnPropertyDescriptors(value);
  if (Reflect.ownKeys(descriptors).some(key => key !== "cwd" && key !== "runProcess" && key !== "environment")) throw new Error("Invalid provider context");
  const cwd = descriptors.cwd;
  const runProcess = descriptors.runProcess;
  if (cwd === undefined || !("value" in cwd) || typeof cwd.value !== "string" || cwd.value.trim() === ""
    || runProcess === undefined || !("value" in runProcess) || typeof runProcess.value !== "function") throw new Error("Invalid provider context");
  const environment = descriptors.environment;
  if (environment === undefined) return Object.freeze({ cwd: cwd.value, runProcess: runProcess.value as ProviderContext["runProcess"] });
  if (!("value" in environment)) throw new Error("Invalid provider context");
  if (environment.value === undefined) return Object.freeze({ cwd: cwd.value, runProcess: runProcess.value as ProviderContext["runProcess"] });
  if (environment.value === null || typeof environment.value !== "object" || isProxy(environment.value) || Object.getPrototypeOf(environment.value) !== Object.prototype) throw new Error("Invalid provider context");
  const environmentDescriptors = Object.getOwnPropertyDescriptors(environment.value);
  const snapshotEnvironment: Record<string, string> = {};
  for (const key of Reflect.ownKeys(environmentDescriptors)) {
    if (typeof key !== "string") throw new Error("Invalid provider context");
    const descriptor = environmentDescriptors[key];
    if (descriptor === undefined || !("value" in descriptor) || typeof descriptor.value !== "string") throw new Error("Invalid provider context");
    snapshotEnvironment[key] = descriptor.value;
  }
  return Object.freeze({ cwd: cwd.value, runProcess: runProcess.value as ProviderContext["runProcess"], environment: Object.freeze(snapshotEnvironment) });
}

type ProbeDirectoryRemover = (path: string) => Promise<void>;

const removeProbeDirectory: ProbeDirectoryRemover = async path => {
  await rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
};

export async function withIsolatedProbeContext<T>(context: ProviderContext, action: (isolatedContext: ProviderContext) => Promise<T>, removeDirectory: ProbeDirectoryRemover = removeProbeDirectory): Promise<T> {
  const cwd = await mkdtemp(join(tmpdir(), "three-aimigos-probe-"));
  try {
    return await action(Object.freeze({ ...context, cwd }));
  } finally {
    // Cleanup is best-effort and must never discard a completed probe result. On Windows a
    // provider CLI descendant that still holds the isolated directory as its working directory
    // makes removal fail with EBUSY, and `force` only suppresses ENOENT. Throwing here would
    // replace a verified probe with an unattributable command failure. A persistent lock may
    // leave the isolated, credential-free temporary directory for later system cleanup.
    try {
      await removeDirectory(cwd);
    } catch { /* best-effort cleanup must not replace the probe result */ }
  }
}

function snapshotProbeTargets(registry: ProviderRegistry, candidates: readonly { provider: "anthropic" | "openai" | "google-gemini" | "xai"; id: string }[]) {
  if (isProxy(registry) || Object.getPrototypeOf(registry) !== Object.prototype) throw new Error("Invalid provider registry");
  const getDescriptor = Object.getOwnPropertyDescriptor(registry, "get");
  if (getDescriptor === undefined || !("value" in getDescriptor) || typeof getDescriptor.value !== "function") throw new Error("Invalid provider registry");
  return Object.freeze(candidates.map(candidate => {
    const adapter: unknown = Reflect.apply(getDescriptor.value as (id: string) => unknown, registry, [candidate.provider]);
    if (adapter === undefined) return Object.freeze({ candidate, receiver: undefined, validateModel: undefined });
    let descriptors: PropertyDescriptorMap;
    try {
      if (adapter === null || typeof adapter !== "object" || isProxy(adapter) || Object.getPrototypeOf(adapter) !== Object.prototype) throw new Error();
      descriptors = Object.getOwnPropertyDescriptors(adapter);
    } catch { throw new Error("Invalid provider adapter"); }
    if (Reflect.ownKeys(descriptors).some(key => !("value" in (descriptors[key as keyof PropertyDescriptorMap] as PropertyDescriptor)))) throw new Error("Invalid provider adapter");
    const id = descriptors.id;
    const validateModel = descriptors.validateModel;
    if (id === undefined || !("value" in id) || id.value !== candidate.provider || validateModel === undefined || !("value" in validateModel) || typeof validateModel.value !== "function") throw new Error("Invalid provider adapter");
    const receiver: Record<PropertyKey, unknown> = {};
    for (const key of Reflect.ownKeys(descriptors)) {
      const descriptor = descriptors[key as keyof PropertyDescriptorMap] as PropertyDescriptor;
      Object.defineProperty(receiver, key, { value: descriptor.value, enumerable: descriptor.enumerable === true, writable: false, configurable: false });
    }
    return Object.freeze({ candidate, receiver: Object.freeze(receiver), validateModel: validateModel.value as ProviderAdapter["validateModel"] });
  }));
}

export function createDefaultCliServices(root: string = process.cwd(), access: ProviderAccessDependencies = {}, writeOut: (value: string) => void = () => {}): CliServices {
  const accessSnapshot = snapshotProviderAccessDependencies(access);
  const registry = accessSnapshot.registry ?? createDefaultProviderRegistry();
  const context = snapshotProbeContext(accessSnapshot.context ?? { cwd: root, runProcess });
  const candidates = accessSnapshot.candidates ?? officialModels.map(model => ({ provider: model.provider, id: model.id }));
  const now = accessSnapshot.now ?? (() => new Date().toISOString());
  const health: HealthDependencies = {
    loadConfig: () => loadProjectConfig(root),
    inspectState: async () => {
      try { return MachineStateSchema.safeParse(JSON.parse(await readFile(statePath(root), "utf8")) as unknown).success ? "healthy" : "corrupt"; }
      catch (error) { return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT" ? "healthy" : "corrupt"; }
    },
    detectProvider: async id => registry.get(id)?.detect({ cwd: root, runProcess }) ?? { provider: id, installed: false, auth: "unknown", recovery: ["install-provider"] }
  };
  const doctor = (): Promise<HealthReport> => runDoctor(health);
  const prerequisites = (): Promise<PrerequisitesReport> => runPrerequisites({
    nodeVersion: process.versions.node,
    loadConfig: () => loadProjectConfig(root),
    gitInstalled: async () => {
      const result = await context.runProcess({ command: "git", args: ["--version"], cwd: root, timeoutMs: 5_000 });
      if (result.timedOut || result.canceled) return "unknown";
      return result.exitCode === 0 ? "installed" : "missing";
    },
    detectProvider: async provider => registry.get(provider)?.detect(context) ?? { provider, installed: false, auth: "unknown", recovery: ["install-provider"] }
  });
  const packageRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
  // The adapter's ModelAccess already names why verification failed (CLI missing, not signed
  // in, model not exposed, unsupported surface, incomplete probe). Preserve that reason so the
  // wizard error can state it instead of reducing every local misconfiguration to one sentence.
  // Every step is guarded: a throwing registry, a rejecting adapter, or a hostile result must
  // surface as an unverified model with the typed wizard error, never as a raw command failure.
  const probeModelAccess = async (model: Pick<CatalogModel, "provider" | "id">): Promise<ModelProbeResult> => {
    let access: unknown;
    try {
      const adapter = registry.get(model.provider);
      if (adapter === undefined) return { verified: false, reason: "install-provider" };
      access = await withIsolatedProbeContext(context, isolatedContext => adapter.validateModel(model.id, { allowBillableProbe: true, context: isolatedContext }));
    } catch {
      return { verified: false };
    }
    return reasonedProbeOutcome(access, model.id);
  };
  return {
    doctor,
    status: () => runStatus({ inspect: () => doctor() }),
    prerequisites,
    init: async () => { await runInit({
      root,
      io: createPromptWizardIO(writeOut),
      environment: () => ({ root, platform: process.platform, nodeVersion: process.version }),
      inspectProviderHealth: async () => ({ providers: await Promise.all((["anthropic", "openai", "google-gemini", "xai"] as const).map(async provider => {
        try {
          const result = await registry.get(provider)?.detect({ cwd: root, runProcess });
          return { provider, status: result === undefined ? "unavailable" : `${result.installed ? "installed" : "not installed"}, ${result.auth}` };
        } catch { return { provider, status: "unavailable" }; }
      })) }),
      probeAccess: model => probeModelAccess(model)
    }); },
    configure: async () => { await runConfigure({ root, io: createPromptWizardIO(writeOut), probeAccess: model => probeModelAccess(model) }); },
    dashboard: request => runDashboardCommand({
      root,
      assetRoot: join(packageRoot, "assets", "dashboard"),
      ...(request.port === undefined ? {} : { port: request.port }),
      openBrowser: request.openBrowser,
      registry,
      context,
      writeOut
    }),
    install: request => runInstall({ ...request, home: homedir(), packageRoot, packageVersion: packageJson.version }),
    uninstall: request => runUninstall({ ...request, home: homedir(), projectRoot: root }),
    start: request => runStart(root, request, {
      registry,
      disclose: disclosure => { writeOut(presentWorkflowDisclosure(disclosure)); },
      createObserver: createDashboardObserver
    }),
    refreshModels: options => refreshModels(options, { refresh: async ({ allowProbe }) => {
      if (!allowProbe) return { refreshed: (await refreshCatalog()).models.length, verified: 0, unavailable: 0 };
      const candidateSnapshots = snapshotCandidates(candidates);
      if (typeof now !== "function" || isProxy(now)) throw new Error("Invalid clock");
      const observed = observedAtSchema.safeParse(now());
      if (!observed.success) throw new Error("Invalid clock");
      const observedAt = observed.data;
      const targets = snapshotProbeTargets(registry, candidateSnapshots);
      const records = await withIsolatedProbeContext(context, isolatedContext => Promise.all(targets.map(async ({ candidate, receiver, validateModel }) => {
        let availability: "verified" | "unavailable" = "unavailable";
        if (receiver !== undefined) {
          try {
            const options = Object.freeze({ allowBillableProbe: true, context: isolatedContext });
            const result: unknown = await Reflect.apply(validateModel, receiver, [candidate.id, options]);
            if (exactModelValidationSuccess(result, candidate.id)) availability = "verified";
          } catch { /* a failed probe is an unavailable model */ }
        }
        const official = officialModels.find(model => model.provider === candidate.provider && model.id === candidate.id);
        return { provider: candidate.provider, id: candidate.id, displayName: official?.displayName ?? candidate.id, availability, capabilities: official?.capabilities ?? {}, observedAt };
      })));
      const catalog = await refreshCatalog({ sources: [{ type: "account-discovery", load: () => Promise.resolve(records) }] });
      return { refreshed: catalog.models.length, verified: records.filter(record => record.availability === "verified").length, unavailable: records.filter(record => record.availability === "unavailable").length };
    } })
  };
}

function selectedHosts(value: unknown): HostId[] {
  if (value === "all") return [...hostIds];
  if (typeof value === "string" && (hostIds as readonly string[]).includes(value)) return [value as HostId];
  throw new Error("Invalid install host");
}

function listHosts(hosts: readonly string[]): string {
  return hosts.length === 0 ? "none" : hosts.join(", ");
}

function presentInstallResult(result: InstallResult): string {
  return `Installed: ${listHosts(result.installed)}\nUpdated: ${listHosts(result.updated)}\nUnowned retained: ${listHosts(result.refusedUnowned)}\nModified retained: ${listHosts(result.retainedModified)}\nRecovery retained: ${result.recoveryArtifacts.length === 0 ? "none" : result.recoveryArtifacts.join(", ")}\nDry run: ${listHosts(result.wouldInstall)}\n`;
}

function presentUninstallResult(result: UninstallResult): string {
  return `Removed: ${listHosts(result.removed)}\nModified retained: ${listHosts(result.retainedModified)}\nRecovery retained: ${result.recoveryArtifacts.length === 0 ? "none" : result.recoveryArtifacts.join(", ")}\nDry run: ${listHosts(result.wouldRemove)}\nProject config removed: ${result.removedProjectConfig ? "yes" : "no"}\nProject config dry run: ${result.wouldRemoveProjectConfig ? "yes" : "no"}\n`;
}

function safeInstallError(error: unknown): string | undefined {
  if (isProxy(error) || !(error instanceof Error)) return undefined;
  return error.message === "Canonical skill is unavailable" ? error.message : undefined;
}

function safeCommandError(error: unknown, actionStarted: boolean): string | undefined {
  if (isProxy(error)) return undefined;
  if (error instanceof ProjectNotInitializedError) return PROJECT_NOT_INITIALIZED_MESSAGE;
  if (error instanceof ProjectAlreadyInitializedError) return error.message;
  if (error instanceof ModelVerificationError) return error.message;
  if (error instanceof ModelProbeDeclinedError) return error.message;
  if (!actionStarted && error instanceof CommanderError && error.code === "commander.missingArgument") {
    return "Missing workflow objective. Usage: three-aimigos start \"<objective>\".";
  }
  return undefined;
}

function parseDashboardPort(value: string): number {
  if (!/^[1-9][0-9]{0,4}$/u.test(value)) throw new InvalidArgumentError("Port must be an integer from 1 through 65535");
  const port = Number(value);
  if (port > 65_535) throw new InvalidArgumentError("Port must be an integer from 1 through 65535");
  return port;
}

export function createProgram(options: CliOptions, state: { exitCode: number; actionStarted: boolean } = { exitCode: 0, actionStarted: false }): Command {
  const program = new Command().name("three-aimigos").description("Configure and run The Three AImigos").version(packageJson.version).helpCommand(true).exitOverride();
  program.configureOutput({ writeOut: value => { options.writeOut(value); }, writeErr: () => {} });
  const reportCommand = (name: "doctor" | "status", service: () => Promise<HealthReport>): void => {
    program.command(name).option("--json").action(async (_commandOptions, command: Command) => {
      state.actionStarted = true;
      const report = sanitizeHealthReport(await service(), name); state.exitCode = report.exitCode;
      options.writeOut(presentReport(report, command.opts<{ json?: unknown }>().json === true ? "json" : "text"));
    });
  };
  reportCommand("doctor", () => options.services.doctor());
  reportCommand("status", () => options.services.status());
  program.command("prerequisites").option("--json").action(async (_commandOptions, command: Command) => {
    state.actionStarted = true;
    if (options.services.prerequisites === undefined) throw new Error("Prerequisite check unavailable");
    const report = sanitizePrerequisitesReport(await options.services.prerequisites());
    state.exitCode = report.exitCode;
    options.writeOut(presentPrerequisites(report, command.opts<{ json?: unknown }>().json === true ? "json" : "text"));
  });
  program.command("models").command("refresh").option("--allow-probe").action(async (_commandOptions, command: Command) => {
    state.actionStarted = true;
    const allowProbe = command.opts<{ allowProbe?: unknown }>().allowProbe === true;
    const result = await options.services.refreshModels({ allowProbe });
    const safe = validateModelsRefreshResult(result, { allowProbe });
    options.writeOut(`Models refreshed: ${String(safe.refreshed)}\nVerified: ${String(safe.verified)}\nUnavailable: ${String(safe.unavailable)}\n`);
  });
  program.command("init").action(async () => {
    state.actionStarted = true;
    if (options.services.init === undefined) throw new Error("Initialization unavailable");
    await options.services.init();
  });
  program.command("configure").action(async () => {
    state.actionStarted = true;
    if (options.services.configure === undefined) throw new Error("Configuration unavailable");
    await options.services.configure();
  });
  program.command("dashboard")
    .option("--port <port>", "Loopback port", parseDashboardPort)
    .option("--no-open", "Do not open the browser")
    .action(async (_commandOptions, command: Command) => {
      state.actionStarted = true;
      if (options.services.dashboard === undefined) throw new Error("Dashboard unavailable");
      const parsed = command.opts<{ port?: unknown; open?: unknown }>();
      await options.services.dashboard({
        port: typeof parsed.port === "number" ? parsed.port : undefined,
        openBrowser: parsed.open !== false
      });
    });
  program.command("install")
    .option("--host <host>", "codex, claude, gemini, or all", "all")
    .option("--dry-run")
    .action(async (_commandOptions, command: Command) => {
      state.actionStarted = true;
      if (options.services.install === undefined) throw new Error("Installation unavailable");
      const parsed = command.opts<{ host?: unknown; dryRun?: unknown }>();
      try {
        const result = await options.services.install({ hosts: selectedHosts(parsed.host), dryRun: parsed.dryRun === true });
        if (result.refusedUnowned.length > 0 || result.retainedModified.length > 0) state.exitCode = 1;
        options.writeOut(presentInstallResult(result));
      } catch (error) {
        const message = safeInstallError(error);
        if (message === undefined) throw error;
        state.exitCode = 2;
        if (options.writeErr !== undefined) options.writeErr(`Error: ${message}\n`);
        else if (options.writeError !== undefined) options.writeError(`Error: ${message}\n`);
        else options.writeOut(`Error: ${message}\n`);
      }
    });
  program.command("uninstall")
    .option("--dry-run")
    .option("--remove-project-config")
    .action(async (_commandOptions, command: Command) => {
      state.actionStarted = true;
      if (options.services.uninstall === undefined) throw new Error("Uninstallation unavailable");
      const parsed = command.opts<{ dryRun?: unknown; removeProjectConfig?: unknown }>();
      const result = await options.services.uninstall({ dryRun: parsed.dryRun === true, removeProjectConfig: parsed.removeProjectConfig === true });
      options.writeOut(presentUninstallResult(result));
    });
  const collect = (value: string, previous: string[]): string[] => [...previous, value];
  const snapshotStrings = (value: unknown): readonly string[] => {
    if (!Array.isArray(value) || !value.every((entry: unknown): entry is string => typeof entry === "string")) {
      throw new Error("Invalid command options");
    }
    return Object.freeze(value.map(entry => entry));
  };
  program.command("start")
    .argument("<objective>")
    .option("--acceptance <criterion>", "Acceptance criterion", collect, [])
    .option("--path <path>", "Permitted project path", collect, [])
    .option("--capability <need>", "Declared capability need", collect, [])
    .option("--role <role>", "Focused workflow role")
    .option("--material", "Treat the result as a material deliverable")
    .option("--whole-repository", "Allow whole-repository context")
    .option("--timeout-seconds <seconds>", "Maximum duration per provider call (default: 300)")
    .action(async (objective: string, _commandOptions: unknown, command: Command) => {
      state.actionStarted = true;
      if (options.services.start === undefined) throw new Error("Workflow start unavailable");
      const parsed = command.opts<{
        acceptance?: unknown;
        path?: unknown;
        capability?: unknown;
        role?: unknown;
        material?: unknown;
        wholeRepository?: unknown;
        timeoutSeconds?: unknown;
      }>();
      const candidate = StartRequestSchema.parse({
        objective,
        acceptanceCriteria: snapshotStrings(parsed.acceptance),
        paths: snapshotStrings(parsed.path),
        capabilityNeeds: snapshotStrings(parsed.capability),
        materialDeliverable: parsed.material === true,
        wholeRepository: parsed.wholeRepository === true,
        ...(typeof parsed.role === "string" ? { focusedRole: parsed.role } : {}),
        ...(parsed.timeoutSeconds === undefined ? {} : { timeoutSeconds: Number(parsed.timeoutSeconds) })
      });
      const request: StartRequest = {
        ...candidate,
        acceptanceCriteria: [...candidate.acceptanceCriteria],
        paths: [...candidate.paths],
        capabilityNeeds: [...candidate.capabilityNeeds]
      };
      Object.freeze(request.acceptanceCriteria);
      Object.freeze(request.paths);
      Object.freeze(request.capabilityNeeds);
      Object.freeze(request);
      const result = WorkflowResultSchema.parse(await options.services.start(request));
      state.exitCode = workflowExitCode(result);
      options.writeOut(presentWorkflowResult(result));
    });
  return program;
}

export async function runCli(arguments_: readonly string[], options: CliOptions): Promise<number> {
  const argumentSnapshot = Object.freeze([...arguments_]);
  if (argumentSnapshot.length === 1 && (argumentSnapshot[0] === "--version" || argumentSnapshot[0] === "-V")) {
    options.writeOut(`${packageJson.version}\n`);
    return 0;
  }
  const requestedHelp = argumentSnapshot.includes("-h") || argumentSnapshot.includes("--help") || argumentSnapshot[0] === "help";
  const state = { exitCode: 0, actionStarted: false };
  try {
    await createProgram(options, state).parseAsync(argumentSnapshot, { from: "user" });
    return state.exitCode;
  } catch (error) {
    if (requestedHelp && !state.actionStarted && !isProxy(error) && error instanceof CommanderError && error.exitCode === 0
      && (error.code === "commander.helpDisplayed" || error.code === "commander.help")) return 0;
    const json = argumentSnapshot.some(argument => argument === "--json");
    const safeMessage = safeCommandError(error, state.actionStarted) ?? "command failed";
    const message = json ? `${JSON.stringify({ error: safeMessage })}\n` : `Error: ${safeMessage}\n`;
    if (json) options.writeOut(message);
    else if (options.writeErr !== undefined) options.writeErr(message);
    else if (options.writeError !== undefined) options.writeError(message);
    else options.writeOut(message);
    return 2;
  }
}

function isDirectExecution(): boolean {
  if (process.argv[1] === undefined) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1]);
  } catch {
    return false;
  }
}

if (isDirectExecution()) {
  const writeOut = (value: string): void => { process.stdout.write(value); };
  void runCli(process.argv.slice(2), { services: createDefaultCliServices(process.cwd(), {}, writeOut), writeOut, writeErr: value => process.stderr.write(value) })
    .then(code => { process.exitCode = code; }, () => { process.exitCode = 2; });
}
