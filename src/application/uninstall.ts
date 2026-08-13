import { createHash, randomUUID } from "node:crypto";
import { link, lstat, readFile, rename, rm } from "node:fs/promises";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { configDirectory, configPath } from "../config/paths.js";
import {
  assertManagedPath,
  hostConfigRoot,
  installedSkillPath,
  readInstallReceipt,
  withHostIntegrationLock,
  writeInstallReceipt,
  type HostId,
  type InstallEnvironment,
  type InstallReceipt
} from "./install.js";

export interface UninstallRequest {
  home?: string;
  projectRoot?: string;
  dryRun?: boolean;
  removeProjectConfig?: boolean;
  environment?: InstallEnvironment;
}

export interface UninstallDependencies {
  beforeOwnedFileCapture?: (file: { host: HostId; logicalPath: string; path: string }) => Promise<void>;
  beforeReceiptPublish?: () => Promise<void>;
}

export interface UninstallResult {
  removed: HostId[];
  retainedModified: HostId[];
  wouldRemove: HostId[];
  removedProjectConfig: boolean;
  wouldRemoveProjectConfig: boolean;
}

interface CapturedFile {
  rollback(): Promise<void>;
  finalize(): Promise<void>;
}

type FileState =
  | { state: "missing" }
  | { state: "not-regular" }
  | { state: "regular"; content: Buffer };

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function absolutePath(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0") || !isAbsolute(value)) throw new Error(`Invalid ${label}`);
  return resolve(value);
}

function sameIdentity(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.birthtimeMs === right.birthtimeMs && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function receiptKey(host: HostId, logicalPath: string): string {
  return `${host}\0${logicalPath}`;
}

function addHost(target: HostId[], host: HostId): void {
  if (!target.includes(host)) target.push(host);
}

async function fileState(path: string): Promise<FileState> {
  let before: Stats;
  try { before = await lstat(path); }
  catch (error) {
    if (isCode(error, "ENOENT")) return { state: "missing" };
    throw error;
  }
  if (before.isSymbolicLink() || !before.isFile()) return { state: "not-regular" };
  const content = await readFile(path);
  const after = await lstat(path);
  if (after.isSymbolicLink() || !after.isFile()) return { state: "not-regular" };
  if (!sameIdentity(before, after)) throw new Error("File changed while reading");
  return { state: "regular", content };
}

async function restoreCapturedFile(backup: string, path: string): Promise<boolean> {
  try {
    await link(backup, path);
    await rm(backup, { force: false });
    return true;
  } catch (error) {
    if (isCode(error, "EEXIST")) return false;
    throw error;
  }
}

async function captureOwnedFile(
  host: HostId,
  logicalPath: string,
  configRoot: string,
  path: string,
  expectedHash: string,
  dependencies: UninstallDependencies
): Promise<CapturedFile | undefined> {
  await dependencies.beforeOwnedFileCapture?.({ host, logicalPath, path });
  await assertManagedPath(configRoot, path);
  const backup = join(dirname(path), `.${logicalPath.replaceAll("/", "-")}.three-aimigos-${randomUUID()}.backup`);
  try { await rename(path, backup); }
  catch (error) {
    if (isCode(error, "ENOENT")) return undefined;
    throw error;
  }
  const captured = await fileState(backup);
  if (captured.state !== "regular" || sha256(captured.content) !== expectedHash) {
    if (!(await restoreCapturedFile(backup, path))) throw new Error("Managed file changed during uninstallation; backup retained");
    return undefined;
  }
  return {
    async rollback(): Promise<void> {
      if (!(await restoreCapturedFile(backup, path))) throw new Error("Unable to restore managed file");
    },
    async finalize(): Promise<void> { await rm(backup, { force: true }); }
  };
}

function assertProjectChild(root: string, path: string): void {
  const value = relative(root, path);
  if (value === "" || value === ".." || value.startsWith(`..${sep}`) || isAbsolute(value)) throw new Error("Invalid project configuration path");
}

async function projectConfigTarget(projectRoot: string): Promise<string | undefined> {
  const root = absolutePath(projectRoot, "project root");
  let rootStats: Stats;
  try { rootStats = await lstat(root); }
  catch (error) { throw isCode(error, "ENOENT") ? new Error("Project root is unavailable") : error; }
  if (rootStats.isSymbolicLink()) throw new Error("Refusing linked project root");
  if (!rootStats.isDirectory()) throw new Error("Project root is not a directory");
  const directory = configDirectory(root);
  const path = configPath(root);
  assertProjectChild(root, directory);
  assertProjectChild(root, path);
  let directoryStats: Stats;
  try { directoryStats = await lstat(directory); }
  catch (error) {
    if (isCode(error, "ENOENT")) return undefined;
    throw error;
  }
  if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) throw new Error("Refusing linked project configuration path");
  let configStats: Stats;
  try { configStats = await lstat(path); }
  catch (error) {
    if (isCode(error, "ENOENT")) return undefined;
    throw error;
  }
  if (configStats.isSymbolicLink() || !configStats.isFile()) throw new Error("Refusing linked project configuration path");
  return path;
}

async function removeProjectConfig(path: string): Promise<boolean> {
  const backup = join(dirname(path), `.config.json.three-aimigos-${randomUUID()}.backup`);
  try { await rename(path, backup); }
  catch (error) {
    if (isCode(error, "ENOENT")) return false;
    throw error;
  }
  const state = await fileState(backup);
  if (state.state !== "regular") {
    if (!(await restoreCapturedFile(backup, path))) throw new Error("Project configuration changed during removal; backup retained");
    throw new Error("Refusing linked project configuration path");
  }
  await rm(backup, { force: false });
  return true;
}

function receiptWith(files: Iterable<InstallReceipt["files"][number]>, packageVersion: string): InstallReceipt {
  return {
    schemaVersion: 2,
    packageVersion,
    files: [...files].sort((left, right) => {
      const host = left.host.localeCompare(right.host);
      return host === 0 ? left.logicalPath.localeCompare(right.logicalPath) : host;
    })
  };
}

async function uninstall(
  options: UninstallRequest,
  home: string,
  projectRoot: string,
  dryRun: boolean,
  removeConfig: boolean,
  dependencies: UninstallDependencies
): Promise<UninstallResult> {
  const result: UninstallResult = { removed: [], retainedModified: [], wouldRemove: [], removedProjectConfig: false, wouldRemoveProjectConfig: false };
  const target = removeConfig ? await projectConfigTarget(projectRoot) : undefined;
  const receipt = await readInstallReceipt(home);
  if (receipt !== undefined) {
    let receiptFiles = new Map(receipt.files.map(file => [receiptKey(file.host, file.logicalPath), file]));
    for (const entry of receipt.files) {
      const configRoot = hostConfigRoot(home, entry.host, options.environment);
      const path = installedSkillPath(home, entry.host, entry.logicalPath, options.environment);
      await assertManagedPath(configRoot, path);
      const current = await fileState(path);
      if (current.state === "missing") {
        if (!dryRun) {
          const nextFiles = new Map(receiptFiles);
          nextFiles.delete(receiptKey(entry.host, entry.logicalPath));
          await writeInstallReceipt(home, receiptWith(nextFiles.values(), receipt.packageVersion), dependencies);
          receiptFiles = nextFiles;
        }
        continue;
      }
      if (current.state !== "regular" || sha256(current.content) !== entry.sha256) {
        addHost(result.retainedModified, entry.host);
        continue;
      }
      if (dryRun) {
        addHost(result.wouldRemove, entry.host);
        continue;
      }
      const captured = await captureOwnedFile(entry.host, entry.logicalPath, configRoot, path, entry.sha256, dependencies);
      if (captured === undefined) {
        addHost(result.retainedModified, entry.host);
        continue;
      }
      const nextFiles = new Map(receiptFiles);
      nextFiles.delete(receiptKey(entry.host, entry.logicalPath));
      try {
        await writeInstallReceipt(home, receiptWith(nextFiles.values(), receipt.packageVersion), dependencies);
      } catch (error) {
        await captured.rollback();
        throw error;
      }
      await captured.finalize();
      receiptFiles = nextFiles;
      addHost(result.removed, entry.host);
    }
  }
  if (target !== undefined) {
    if (dryRun) result.wouldRemoveProjectConfig = true;
    else result.removedProjectConfig = await removeProjectConfig(target);
  }
  result.removed = result.removed.filter(host => !result.retainedModified.includes(host));
  result.wouldRemove = result.wouldRemove.filter(host => !result.retainedModified.includes(host));
  return result;
}

export async function runUninstall(options: UninstallRequest, dependencies: UninstallDependencies = {}): Promise<UninstallResult> {
  const home = absolutePath(options.home ?? homedir(), "home directory");
  const projectRoot = absolutePath(options.projectRoot ?? process.cwd(), "project root");
  const dryRun = options.dryRun === true;
  const removeConfig = options.removeProjectConfig === true;
  const effectiveOptions: UninstallRequest = { ...options, environment: options.environment ?? process.env };
  const action = (): Promise<UninstallResult> => uninstall(effectiveOptions, home, projectRoot, dryRun, removeConfig, dependencies);
  return dryRun ? action() : withHostIntegrationLock(home, action);
}
