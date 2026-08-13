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

async function writeAtomically(path: string, value: unknown): Promise<void> {
  const directory = dirname(path);
  const temporaryPath = join(directory, `.${basename(path)}.${randomUUID()}.tmp`);
  const contents = `${JSON.stringify(value, null, 2)}\n`;

  await mkdir(directory, { recursive: true });

  try {
    await writeFile(temporaryPath, contents, { encoding: "utf8", mode: 0o600, flag: "wx" });
    await rename(temporaryPath, path);
  } finally {
    await rm(temporaryPath, { force: true });
  }
}

export async function loadProjectConfig(root: string): Promise<ProjectConfig> {
  const contents = await readFile(configPath(root), "utf8");
  return ProjectConfigSchema.parse(JSON.parse(contents));
}

export async function saveProjectConfig(root: string, config: ProjectConfig): Promise<void> {
  await writeAtomically(configPath(root), ProjectConfigSchema.parse(config));
}

export async function saveMachineState(root: string, state: MachineState): Promise<void> {
  await writeAtomically(statePath(root), MachineStateSchema.parse(state));
}
