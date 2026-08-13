import { execa } from "execa";
import { lock as lockFile } from "proper-lockfile";
import { link, mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
import type { Stats } from "node:fs";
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

export interface ProjectConfigLock {
  assertOwned(): Promise<void>;
  release(): Promise<void>;
}

export type ProjectConfigLockAcquirer = (path: string) => Promise<ProjectConfigLock>;

export interface ConfigStoreOptions {
  platform?: NodeJS.Platform;
  runWindowsCommand?: WindowsCommandRunner;
  beforeProjectConfigCommit?: (operation: ProjectConfigOperation) => Promise<void>;
  beforeAtomicProjectConfigReplace?: (operation: "save" | "update") => Promise<void>;
  acquireProjectConfigLock?: ProjectConfigLockAcquirer;
  lockStaleMs?: number;
}

interface StoreOptions {
  platform: NodeJS.Platform;
  runWindowsCommand: WindowsCommandRunner;
  beforeProjectConfigCommit: (operation: ProjectConfigOperation) => Promise<void>;
  beforeAtomicProjectConfigReplace: (operation: "save" | "update") => Promise<void>;
  acquireProjectConfigLock: ProjectConfigLockAcquirer;
}

interface ConfigSnapshot {
  config: ProjectConfig;
  identity: Stats;
}

const CONFLICT = "Configuration conflict";

const defaultWindowsCommandRunner: WindowsCommandRunner = async (command, arguments_) => {
  const result = await execa(command, arguments_, { reject: false, shell: false });
  return { exitCode: result.exitCode ?? -1, stdout: result.stdout };
};

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function conflict(cause?: unknown): Error {
  return cause === undefined ? new Error(CONFLICT) : new Error(CONFLICT, { cause });
}

function sameIdentity(left: Stats, right: Stats): boolean {
  return left.dev === right.dev
    && left.ino === right.ino
    && left.birthtimeMs === right.birthtimeMs
    && left.size === right.size
    && left.mtimeMs === right.mtimeMs
    && left.ctimeMs === right.ctimeMs;
}

function sameFileObject(left: Stats, right: Stats): boolean {
  return left.dev === right.dev
    && left.ino === right.ino
    && left.birthtimeMs === right.birthtimeMs;
}

function createProperLockAcquirer(stale: number): ProjectConfigLockAcquirer {
  return async (path) => {
    let compromised: Error | undefined;
    let releaseLibraryLock: (() => Promise<void>) | undefined;
    let lockIdentity: Stats;
    const lockPath = `${path}.lock`;

    try {
      releaseLibraryLock = await lockFile(path, {
        realpath: false,
        stale,
        update: Math.max(1_000, Math.floor(stale / 3)),
        retries: { retries: 2, factor: 1, minTimeout: 25, maxTimeout: 25 },
        onCompromised: (error) => { compromised = error; }
      });
      lockIdentity = await stat(lockPath);
    } catch (error) {
      if (releaseLibraryLock !== undefined) await releaseLibraryLock().catch(() => undefined);
      throw conflict(error);
    }

    const assertOwned = async (): Promise<void> => {
      if (compromised !== undefined) throw conflict(compromised);
      try {
        if (!sameFileObject(lockIdentity, await stat(lockPath))) throw conflict();
      } catch (error) {
        throw error instanceof Error && error.message === CONFLICT ? error : conflict(error);
      }
    };

    return {
      assertOwned,
      async release(): Promise<void> {
        try {
          await assertOwned();
        } catch {
          // proper-lockfile's lease monitor will mark the replaced lock compromised.
          return;
        }
        try {
          await releaseLibraryLock();
        } catch (error) {
          throw conflict(error);
        }
      }
    };
  };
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

async function readConfigSnapshot(path: string): Promise<ConfigSnapshot> {
  const handle = await open(path, "r");
  try {
    const before = await handle.stat();
    const contents = await handle.readFile({ encoding: "utf8" });
    const after = await handle.stat();
    if (!sameIdentity(before, after)) throw conflict();
    return { config: ProjectConfigSchema.parse(JSON.parse(contents)), identity: after };
  } catch (error) {
    throw error instanceof Error && error.message === CONFLICT ? error : conflict(error);
  } finally {
    await handle.close();
  }
}

async function replacePrepared(temporaryPath: string, path: string): Promise<void> {
  await rename(temporaryPath, path);
}

async function replaceAtomically(path: string, value: unknown, options: StoreOptions): Promise<void> {
  const temporaryPath = await prepareTemporaryFile(path, value, options);
  try {
    await replacePrepared(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

async function publishNoClobber(temporaryPath: string, path: string): Promise<void> {
  try {
    await link(temporaryPath, path);
  } catch (error) {
    if (isCode(error, "EEXIST")) throw conflict(error);
    throw error;
  }
}

async function withConfigLock<T>(
  root: string,
  options: StoreOptions,
  action: (lock: ProjectConfigLock) => Promise<T>
): Promise<T> {
  const path = configPath(root);
  await mkdir(dirname(path), { recursive: true });
  const lock = await options.acquireProjectConfigLock(path);
  try {
    await lock.assertOwned();
    return await action(lock);
  } finally {
    await lock.release();
  }
}

function sameConfig(left: ProjectConfig, right: ProjectConfig): boolean {
  return JSON.stringify(ProjectConfigSchema.parse(left)) === JSON.stringify(ProjectConfigSchema.parse(right));
}

export function createConfigStore(config: ConfigStoreOptions = {}) {
  const options: StoreOptions = {
    platform: config.platform ?? process.platform,
    runWindowsCommand: config.runWindowsCommand ?? defaultWindowsCommandRunner,
    beforeProjectConfigCommit: config.beforeProjectConfigCommit ?? (() => Promise.resolve()),
    beforeAtomicProjectConfigReplace: config.beforeAtomicProjectConfigReplace ?? (() => Promise.resolve()),
    acquireProjectConfigLock: config.acquireProjectConfigLock
      ?? createProperLockAcquirer(config.lockStaleMs ?? 30_000)
  };

  return {
    async loadProjectConfig(root: string): Promise<ProjectConfig> {
      return ProjectConfigSchema.parse(JSON.parse(await open(configPath(root), "r").then(async (handle) => {
        try { return await handle.readFile({ encoding: "utf8" }); }
        finally { await handle.close(); }
      })));
    },
    async saveProjectConfig(root: string, projectConfig: ProjectConfig): Promise<void> {
      const parsed = ProjectConfigSchema.parse(projectConfig);
      await withConfigLock(root, options, async (lock) => {
        const path = configPath(root);
        const temporaryPath = await prepareTemporaryFile(path, parsed, options);
        try {
          await options.beforeProjectConfigCommit("save");
          await lock.assertOwned();
          await options.beforeAtomicProjectConfigReplace("save");
          await lock.assertOwned();
          await replacePrepared(temporaryPath, path);
        } finally {
          await rm(temporaryPath, { force: true });
        }
      });
    },
    async createProjectConfig(root: string, projectConfig: ProjectConfig): Promise<void> {
      const parsed = ProjectConfigSchema.parse(projectConfig);
      await withConfigLock(root, options, async (lock) => {
        const path = configPath(root);
        const temporaryPath = await prepareTemporaryFile(path, parsed, options);
        try {
          await options.beforeProjectConfigCommit("create");
          await lock.assertOwned();
          await publishNoClobber(temporaryPath, path);
        } finally {
          await rm(temporaryPath, { force: true });
        }
      });
    },
    async updateProjectConfigIfUnchanged(root: string, expected: ProjectConfig, projectConfig: ProjectConfig): Promise<void> {
      const parsedExpected = ProjectConfigSchema.parse(expected);
      const parsedNext = ProjectConfigSchema.parse(projectConfig);
      await withConfigLock(root, options, async (lock) => {
        const path = configPath(root);
        const initial = await readConfigSnapshot(path);
        if (!sameConfig(initial.config, parsedExpected)) {
          throw new Error("Configuration changed; reload and try again");
        }

        const temporaryPath = await prepareTemporaryFile(path, parsedNext, options);
        try {
          await options.beforeProjectConfigCommit("update");
          await lock.assertOwned();
          await options.beforeAtomicProjectConfigReplace("update");
          await lock.assertOwned();
          const current = await readConfigSnapshot(path);
          if (!sameIdentity(initial.identity, current.identity) || !sameConfig(current.config, parsedExpected)) {
            throw conflict();
          }
          await replacePrepared(temporaryPath, path);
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
