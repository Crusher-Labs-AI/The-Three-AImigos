import { execa } from "execa";
import { link, mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { hostname as systemHostname } from "node:os";
import { basename, dirname, join } from "node:path";
import { randomUUID } from "node:crypto";

import { configPath, statePath } from "./paths.js";
import {
  MachineStateSchema,
  ProjectConfigSchema,
  type MachineState,
  type ProjectConfig
} from "./schema.js";

interface WindowsCommandResult {
  exitCode: number;
  stdout: string;
}

export type WindowsCommandRunner = (
  command: string,
  arguments_: readonly string[]
) => Promise<WindowsCommandResult>;

type ProjectConfigOperation = "create" | "save" | "update";

export interface ConfigStoreOptions {
  platform?: NodeJS.Platform;
  runWindowsCommand?: WindowsCommandRunner;
  beforeProjectConfigCommit?: (operation: ProjectConfigOperation) => Promise<void>;
  now?: () => number;
  hostname?: string;
  isProcessAlive?: (pid: number) => boolean;
  lockStaleMs?: number;
}

interface StoreOptions {
  platform: NodeJS.Platform;
  runWindowsCommand: WindowsCommandRunner;
  beforeProjectConfigCommit: (operation: ProjectConfigOperation) => Promise<void>;
  now: () => number;
  hostname: string;
  isProcessAlive: (pid: number) => boolean;
  lockStaleMs: number;
}

interface LockMetadata {
  version: 1;
  pid: number;
  hostname: string;
  createdAt: number;
  nonce: string;
}

const CONFLICT = "Configuration conflict";

const defaultWindowsCommandRunner: WindowsCommandRunner = async (command, arguments_) => {
  const result = await execa(command, arguments_, { reject: false, shell: false });
  return { exitCode: result.exitCode ?? -1, stdout: result.stdout };
};

function defaultProcessAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return !(typeof error === "object" && error !== null && "code" in error && error.code === "ESRCH");
  }
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

async function protectWindowsTemporaryFile(
  temporaryPath: string,
  runWindowsCommand: WindowsCommandRunner
): Promise<void> {
  try {
    const identity = await runWindowsCommand("whoami", []);
    const principal = identity.exitCode === 0 ? identity.stdout.trim() : "";
    if (principal.length === 0) throw new Error("Windows identity lookup failed");

    const acl = await runWindowsCommand("icacls", [
      temporaryPath,
      "/inheritance:r",
      "/grant:r",
      `${principal}:(F)`
    ]);
    if (acl.exitCode !== 0) throw new Error("Windows ACL application failed");
  } catch {
    throw new Error("Unable to protect Windows configuration file");
  }
}

async function prepareTemporaryFile(
  path: string,
  value: unknown,
  options: StoreOptions
): Promise<string> {
  const directory = dirname(path);
  const temporaryPath = join(directory, `.${basename(path)}.${randomUUID()}.tmp`);
  await mkdir(directory, { recursive: true });
  await writeFile(temporaryPath, "", { encoding: "utf8", mode: 0o600, flag: "wx" });
  try {
    if (options.platform === "win32") {
      await protectWindowsTemporaryFile(temporaryPath, options.runWindowsCommand);
    }
    await writeFile(temporaryPath, `${JSON.stringify(value, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
      flag: "w"
    });
    return temporaryPath;
  } catch (error) {
    await rm(temporaryPath, { force: true });
    throw error;
  }
}

async function replaceAtomically(path: string, value: unknown, options: StoreOptions): Promise<void> {
  const temporaryPath = await prepareTemporaryFile(path, value, options);
  try {
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

function parseLock(value: string): LockMetadata | undefined {
  try {
    const parsed: unknown = JSON.parse(value);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return undefined;
    const record = parsed as Record<string, unknown>;
    if (Object.keys(record).sort().join(",") !== "createdAt,hostname,nonce,pid,version") return undefined;
    if (record.version !== 1 || !Number.isSafeInteger(record.pid) || (record.pid as number) <= 0) return undefined;
    if (typeof record.hostname !== "string" || record.hostname.length === 0) return undefined;
    if (typeof record.createdAt !== "number" || !Number.isFinite(record.createdAt)) return undefined;
    if (typeof record.nonce !== "string" || record.nonce.length === 0) return undefined;
    return record as unknown as LockMetadata;
  } catch {
    return undefined;
  }
}

function sameLock(left: LockMetadata, right: LockMetadata): boolean {
  return left.pid === right.pid && left.hostname === right.hostname
    && left.createdAt === right.createdAt && left.nonce === right.nonce;
}

function isVerifiedStale(metadata: LockMetadata, options: StoreOptions): boolean {
  return metadata.hostname === options.hostname
    && options.now() - metadata.createdAt > options.lockStaleMs
    && !options.isProcessAlive(metadata.pid);
}

async function restoreQuarantinedLock(quarantinePath: string, lockPath: string): Promise<void> {
  try {
    await link(quarantinePath, lockPath);
    await rm(quarantinePath, { force: true });
  } catch (error) {
    if (!isCode(error, "EEXIST")) throw error;
  }
}

async function recoverStaleLock(lockPath: string, observed: LockMetadata, options: StoreOptions): Promise<void> {
  const quarantinePath = `${lockPath}.${randomUUID()}.stale`;
  try {
    await rename(lockPath, quarantinePath);
  } catch (error) {
    throw new Error(CONFLICT, { cause: error });
  }
  try {
    const quarantined = parseLock(await readFile(quarantinePath, "utf8"));
    if (quarantined === undefined || !sameLock(quarantined, observed) || !isVerifiedStale(quarantined, options)) {
      await restoreQuarantinedLock(quarantinePath, lockPath);
      throw new Error(CONFLICT);
    }
    await rm(quarantinePath, { force: true });
  } catch (error) {
    if (!isCode(error, "ENOENT")) throw error;
    throw new Error(CONFLICT, { cause: error });
  }
}

async function acquireConfigLock(root: string, options: StoreOptions): Promise<{ path: string; metadata: LockMetadata }> {
  const lockPath = join(dirname(configPath(root)), ".config.lock");
  await mkdir(dirname(lockPath), { recursive: true });
  const metadata: LockMetadata = {
    version: 1,
    pid: process.pid,
    hostname: options.hostname,
    createdAt: options.now(),
    nonce: randomUUID()
  };
  const create = async (): Promise<void> => {
    await writeFile(lockPath, JSON.stringify(metadata), { encoding: "utf8", mode: 0o600, flag: "wx" });
  };
  try {
    await create();
  } catch (error) {
    if (!isCode(error, "EEXIST")) throw new Error(CONFLICT, { cause: error });
    let observed: LockMetadata | undefined;
    try {
      observed = parseLock(await readFile(lockPath, "utf8"));
    } catch (readError) {
      throw new Error(CONFLICT, { cause: readError });
    }
    if (observed === undefined || !isVerifiedStale(observed, options)) throw new Error(CONFLICT, { cause: error });
    await recoverStaleLock(lockPath, observed, options);
    try {
      await create();
    } catch (retryError) {
      throw new Error(CONFLICT, { cause: retryError });
    }
  }
  return { path: lockPath, metadata };
}

async function releaseConfigLock(lock: { path: string; metadata: LockMetadata }): Promise<void> {
  const quarantinePath = `${lock.path}.${randomUUID()}.release`;
  try {
    await rename(lock.path, quarantinePath);
  } catch (error) {
    if (isCode(error, "ENOENT")) return;
    return;
  }
  try {
    const moved = parseLock(await readFile(quarantinePath, "utf8"));
    if (moved !== undefined && sameLock(moved, lock.metadata)) {
      await rm(quarantinePath, { force: true });
    } else {
      await restoreQuarantinedLock(quarantinePath, lock.path);
    }
  } catch {
    await restoreQuarantinedLock(quarantinePath, lock.path).catch(() => undefined);
  }
}

async function withConfigLock<T>(root: string, options: StoreOptions, action: () => Promise<T>): Promise<T> {
  const lock = await acquireConfigLock(root, options);
  try {
    return await action();
  } finally {
    await releaseConfigLock(lock);
  }
}

function sameConfig(left: ProjectConfig, right: ProjectConfig): boolean {
  return JSON.stringify(ProjectConfigSchema.parse(left)) === JSON.stringify(ProjectConfigSchema.parse(right));
}

function sameIdentity(left: Awaited<ReturnType<typeof stat>>, right: Awaited<ReturnType<typeof stat>>): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.mtimeMs === right.mtimeMs;
}

async function publishNoClobber(temporaryPath: string, path: string): Promise<void> {
  try {
    await link(temporaryPath, path);
  } catch (error) {
    if (isCode(error, "EEXIST")) throw new Error(CONFLICT, { cause: error });
    throw error;
  }
}

export function createConfigStore(config: ConfigStoreOptions = {}) {
  const options: StoreOptions = {
    platform: config.platform ?? process.platform,
    runWindowsCommand: config.runWindowsCommand ?? defaultWindowsCommandRunner,
    beforeProjectConfigCommit: config.beforeProjectConfigCommit ?? (() => Promise.resolve()),
    now: config.now ?? Date.now,
    hostname: config.hostname ?? systemHostname(),
    isProcessAlive: config.isProcessAlive ?? defaultProcessAlive,
    lockStaleMs: config.lockStaleMs ?? 30_000
  };

  return {
    async loadProjectConfig(root: string): Promise<ProjectConfig> {
      return ProjectConfigSchema.parse(JSON.parse(await readFile(configPath(root), "utf8")));
    },
    async saveProjectConfig(root: string, projectConfig: ProjectConfig): Promise<void> {
      const parsed = ProjectConfigSchema.parse(projectConfig);
      await withConfigLock(root, options, async () => {
        await options.beforeProjectConfigCommit("save");
        await replaceAtomically(configPath(root), parsed, options);
      });
    },
    async createProjectConfig(root: string, projectConfig: ProjectConfig): Promise<void> {
      const parsed = ProjectConfigSchema.parse(projectConfig);
      await withConfigLock(root, options, async () => {
        const path = configPath(root);
        const temporaryPath = await prepareTemporaryFile(path, parsed, options);
        try {
          await options.beforeProjectConfigCommit("create");
          await publishNoClobber(temporaryPath, path);
        } finally {
          await rm(temporaryPath, { force: true });
        }
      });
    },
    async updateProjectConfigIfUnchanged(root: string, expected: ProjectConfig, projectConfig: ProjectConfig): Promise<void> {
      const parsedExpected = ProjectConfigSchema.parse(expected);
      const parsedNext = ProjectConfigSchema.parse(projectConfig);
      await withConfigLock(root, options, async () => {
        const path = configPath(root);
        let current: ProjectConfig;
        let identity: Awaited<ReturnType<typeof stat>>;
        try {
          current = ProjectConfigSchema.parse(JSON.parse(await readFile(path, "utf8")));
          identity = await stat(path);
        } catch (error) {
          throw new Error(CONFLICT, { cause: error });
        }
        if (!sameConfig(current, parsedExpected)) throw new Error("Configuration changed; reload and try again");
        const temporaryPath = await prepareTemporaryFile(path, parsedNext, options);
        const previousPath = `${path}.${randomUUID()}.previous`;
        try {
          await options.beforeProjectConfigCommit("update");
          if (!sameIdentity(identity, await stat(path))) throw new Error(CONFLICT);
          await rename(path, previousPath);
          if (!sameIdentity(identity, await stat(previousPath))) {
            await restoreQuarantinedLock(previousPath, path);
            await rm(previousPath, { force: true });
            throw new Error(CONFLICT);
          }
          try {
            await publishNoClobber(temporaryPath, path);
          } catch (error) {
            await restoreQuarantinedLock(previousPath, path);
            await rm(previousPath, { force: true });
            throw error;
          }
          await rm(previousPath, { force: true });
        } catch (error) {
          if (isCode(error, "ENOENT")) throw new Error(CONFLICT, { cause: error });
          throw error;
        } finally {
          await rm(temporaryPath, { force: true });
        }
      });
    },
    async saveMachineState(root: string, state: MachineState): Promise<void> {
      await replaceAtomically(statePath(root), MachineStateSchema.parse(state), options);
    }
  };
}

const defaultConfigStore = createConfigStore();

export const loadProjectConfig = (root: string): Promise<ProjectConfig> =>
  defaultConfigStore.loadProjectConfig(root);
export const saveProjectConfig = (root: string, config: ProjectConfig): Promise<void> =>
  defaultConfigStore.saveProjectConfig(root, config);
export const createProjectConfig = (root: string, config: ProjectConfig): Promise<void> =>
  defaultConfigStore.createProjectConfig(root, config);
export const updateProjectConfigIfUnchanged = (root: string, expected: ProjectConfig, config: ProjectConfig): Promise<void> =>
  defaultConfigStore.updateProjectConfigIfUnchanged(root, expected, config);
export const saveMachineState = (root: string, state: MachineState): Promise<void> =>
  defaultConfigStore.saveMachineState(root, state);
