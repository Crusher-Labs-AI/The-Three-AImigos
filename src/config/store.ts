import { execa } from "execa";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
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

export interface ConfigStoreOptions {
  platform?: NodeJS.Platform;
  runWindowsCommand?: WindowsCommandRunner;
}

const defaultWindowsCommandRunner: WindowsCommandRunner = async (command, arguments_) => {
  const result = await execa(command, arguments_, { reject: false, shell: false });
  return { exitCode: result.exitCode ?? -1, stdout: result.stdout };
};

async function protectWindowsTemporaryFile(
  temporaryPath: string,
  runWindowsCommand: WindowsCommandRunner
): Promise<void> {
  try {
    const identity = await runWindowsCommand("whoami", []);
    const principal = identity.exitCode === 0 ? identity.stdout.trim() : "";

    if (principal.length === 0) {
      throw new Error("Windows identity lookup failed");
    }

    const acl = await runWindowsCommand("icacls", [
      temporaryPath,
      "/inheritance:r",
      "/grant:r",
      `${principal}:(F)`
    ]);

    if (acl.exitCode !== 0) {
      throw new Error("Windows ACL application failed");
    }
  } catch {
    throw new Error("Unable to protect Windows configuration file");
  }
}

async function writeAtomically(
  path: string,
  value: unknown,
  options: Required<ConfigStoreOptions>
): Promise<void> {
  const directory = dirname(path);
  const temporaryPath = join(directory, `.${basename(path)}.${randomUUID()}.tmp`);
  const contents = `${JSON.stringify(value, null, 2)}\n`;

  await mkdir(directory, { recursive: true });

  try {
    await writeFile(temporaryPath, "", { encoding: "utf8", mode: 0o600, flag: "wx" });

    if (options.platform === "win32") {
      await protectWindowsTemporaryFile(temporaryPath, options.runWindowsCommand);
    }

    await writeFile(temporaryPath, contents, { encoding: "utf8", mode: 0o600, flag: "w" });
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

async function withConfigLock<T>(root: string, action: () => Promise<T>): Promise<T> {
  const directory = dirname(configPath(root));
  const lockPath = join(directory, ".config.lock");
  await mkdir(directory, { recursive: true });
  try {
    await writeFile(lockPath, "", { encoding: "utf8", mode: 0o600, flag: "wx" });
  } catch {
    throw new Error("Configuration conflict");
  }
  try {
    return await action();
  } finally {
    await rm(lockPath, { force: true });
  }
}

function sameConfig(left: ProjectConfig, right: ProjectConfig): boolean {
  return JSON.stringify(ProjectConfigSchema.parse(left)) === JSON.stringify(ProjectConfigSchema.parse(right));
}

export function createConfigStore(config: ConfigStoreOptions = {}) {
  const options: Required<ConfigStoreOptions> = {
    platform: config.platform ?? process.platform,
    runWindowsCommand: config.runWindowsCommand ?? defaultWindowsCommandRunner
  };

  return {
    async loadProjectConfig(root: string): Promise<ProjectConfig> {
      const contents = await readFile(configPath(root), "utf8");
      return ProjectConfigSchema.parse(JSON.parse(contents));
    },
    async saveProjectConfig(root: string, projectConfig: ProjectConfig): Promise<void> {
      await writeAtomically(configPath(root), ProjectConfigSchema.parse(projectConfig), options);
    },
    async createProjectConfig(root: string, projectConfig: ProjectConfig): Promise<void> {
      const parsed = ProjectConfigSchema.parse(projectConfig);
      await withConfigLock(root, async () => {
        try {
          await readFile(configPath(root), "utf8");
          throw new Error("Configuration already exists");
        } catch (error) {
          if (!(typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT")) throw error;
        }
        await writeAtomically(configPath(root), parsed, options);
      });
    },
    async updateProjectConfigIfUnchanged(root: string, expected: ProjectConfig, projectConfig: ProjectConfig): Promise<void> {
      const parsedExpected = ProjectConfigSchema.parse(expected);
      const parsedNext = ProjectConfigSchema.parse(projectConfig);
      await withConfigLock(root, async () => {
        let current: ProjectConfig;
        try {
          current = ProjectConfigSchema.parse(JSON.parse(await readFile(configPath(root), "utf8")));
        } catch {
          throw new Error("Configuration conflict");
        }
        if (!sameConfig(current, parsedExpected)) throw new Error("Configuration changed; reload and try again");
        await writeAtomically(configPath(root), parsedNext, options);
      });
    },
    async saveMachineState(root: string, state: MachineState): Promise<void> {
      await writeAtomically(statePath(root), MachineStateSchema.parse(state), options);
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
