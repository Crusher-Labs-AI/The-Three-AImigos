import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, open, rename } from "node:fs/promises";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { configDirectory, configPath } from "../config/paths.js";
import {
  applyReceiptChange,
  assertManagedPath,
  boundInstalledSkillPath,
  clearHostIntegrationJournal,
  createInstallReceipt,
  hostIds,
  hostRecoveryDirectory,
  readInstallReceipt,
  recoverPendingHostIntegrationJournal,
  skillRootForConfigRoot,
  withHostIntegrationLock,
  writeInstallReceipt,
  type HostId,
  type InstallDependencies,
  type InstallEnvironment,
  type InstallReceipt,
  type ReceiptFile
} from "./install.js";

export interface UninstallRequest {
  home?: string;
  projectRoot?: string;
  dryRun?: boolean;
  removeProjectConfig?: boolean;
  environment?: InstallEnvironment;
}

export interface UninstallDependencies {
  beforeOwnedFileCapture?: InstallDependencies["beforeOwnedFileCapture"] | undefined;
  afterOwnedFileCapture?: InstallDependencies["afterOwnedFileCapture"] | undefined;
  afterDestinationPublish?: InstallDependencies["afterDestinationPublish"] | undefined;
  beforeReceiptPublish?: InstallDependencies["beforeReceiptPublish"] | undefined;
  beforeProjectConfigCapture?: (() => Promise<void>) | undefined;
  beforeProjectConfigRename?: ((target: { recoveryDirectory: string }) => Promise<void>) | undefined;
}

export interface UninstallResult {
  removed: HostId[];
  retainedModified: HostId[];
  wouldRemove: HostId[];
  removedProjectConfig: boolean;
  wouldRemoveProjectConfig: boolean;
  recoveryArtifacts: string[];
}

interface ProjectConfigTarget {
  root: string;
  rootStats: Stats;
  directory: string;
  directoryStats: Stats;
  path: string;
  fileStats: Stats;
}
interface ProjectRecoveryTarget {
  directory: string;
  directoryStats: Stats;
}
type FileState = { state: "missing" } | { state: "not-regular" } | { state: "regular"; content: Buffer };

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

function sameObject(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.birthtimeMs === right.birthtimeMs;
}

function sha256(value: Buffer): string { return createHash("sha256").update(value).digest("hex"); }
function addHost(target: HostId[], host: HostId): void { if (!target.includes(host)) target.push(host); }
function addPath(target: string[], path: string): void { if (!target.includes(path)) target.push(path); }

async function fileState(path: string): Promise<FileState> {
  let handle: Awaited<ReturnType<typeof open>>;
  try { handle = await open(path, "r"); }
  catch (error) { if (isCode(error, "ENOENT")) return { state: "missing" }; throw error; }
  try {
    const before = await handle.stat();
    if (!before.isFile()) return { state: "not-regular" };
    const content = await handle.readFile();
    const after = await handle.stat();
    const named = await lstat(path);
    if (named.isSymbolicLink() || !named.isFile() || !sameIdentity(before, after) || !sameIdentity(after, named)) throw new Error("File changed while reading");
    return { state: "regular", content };
  } finally { await handle.close(); }
}

function receiptWithout(receipt: InstallReceipt, file: ReceiptFile): InstallReceipt {
  return createInstallReceipt(receipt.packageVersion, receipt.files.filter(item => !(item.host === file.host && item.configRoot === file.configRoot && item.logicalPath === file.logicalPath)), receipt.recovery);
}

function projectRecoveryDirectory(root: string): string { return join(root, ".three-aimigos-recovery"); }

async function projectConfigTarget(projectRoot: string): Promise<ProjectConfigTarget | undefined> {
  const root = absolutePath(projectRoot, "project root");
  let rootStats: Stats;
  try { rootStats = await lstat(root); }
  catch (error) { if (isCode(error, "ENOENT")) return undefined; throw error; }
  if (rootStats.isSymbolicLink()) throw new Error("Refusing linked project root");
  if (!rootStats.isDirectory()) throw new Error("Invalid project root");
  const directory = configDirectory(root);
  let directoryStats: Stats;
  try { directoryStats = await lstat(directory); }
  catch (error) { if (isCode(error, "ENOENT")) return undefined; throw error; }
  if (directoryStats.isSymbolicLink()) throw new Error("Refusing linked project configuration path");
  if (!directoryStats.isDirectory()) throw new Error("Invalid project configuration path");
  const path = configPath(root);
  let fileStats: Stats;
  try { fileStats = await lstat(path); }
  catch (error) { if (isCode(error, "ENOENT")) return undefined; throw error; }
  if (fileStats.isSymbolicLink()) throw new Error("Refusing linked project configuration path");
  if (!fileStats.isFile()) throw new Error("Invalid project configuration path");
  return { root, rootStats, directory, directoryStats, path, fileStats };
}

async function assertProjectTargetCurrent(target: ProjectConfigTarget): Promise<void> {
  const rootStats = await lstat(target.root);
  const directoryStats = await lstat(target.directory);
  const fileStats = await lstat(target.path);
  if (rootStats.isSymbolicLink()) throw new Error("Refusing linked project root");
  if (directoryStats.isSymbolicLink() || fileStats.isSymbolicLink()) throw new Error("Refusing linked project configuration path");
  if (!sameObject(target.rootStats, rootStats) || !sameObject(target.directoryStats, directoryStats) || !sameIdentity(target.fileStats, fileStats)) {
    throw new Error("Project configuration changed during removal; retained safely");
  }
}

async function projectRecoveryTarget(target: ProjectConfigTarget): Promise<ProjectRecoveryTarget> {
  const directory = projectRecoveryDirectory(target.root);
  try {
    const state = await lstat(directory);
    if (state.isSymbolicLink() || !state.isDirectory()) throw new Error("Refusing linked project recovery path");
  } catch (error) {
    if (!isCode(error, "ENOENT")) throw error;
    await mkdir(directory, { mode: 0o700 });
    const state = await lstat(directory);
    if (state.isSymbolicLink() || !state.isDirectory()) throw new Error("Refusing linked project recovery path", { cause: error });
  }
  const directoryStats = await lstat(directory);
  if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) throw new Error("Refusing linked project recovery path");
  return { directory, directoryStats };
}

async function assertProjectRecoveryCurrent(target: ProjectConfigTarget, recovery: ProjectRecoveryTarget): Promise<void> {
  const rootStats = await lstat(target.root);
  const directoryStats = await lstat(recovery.directory);
  if (rootStats.isSymbolicLink() || !sameObject(target.rootStats, rootStats)) throw new Error("Project recovery path changed during removal; retained safely");
  if (directoryStats.isSymbolicLink() || !directoryStats.isDirectory()) throw new Error("Refusing linked project recovery path");
  if (!sameObject(recovery.directoryStats, directoryStats)) throw new Error("Project recovery path changed during removal; retained safely");
}

async function removeProjectConfig(target: ProjectConfigTarget, dependencies: UninstallDependencies): Promise<string> {
  await dependencies.beforeProjectConfigCapture?.();
  // Node has no fd-relative rename. This is a revalidated identity window, not a destructive unlink: any mismatch fails before capture.
  await assertProjectTargetCurrent(target);
  const recovery = await projectRecoveryTarget(target);
  const recoveryPath = join(recovery.directory, `config.${randomUUID()}.recovery`);
  await dependencies.beforeProjectConfigRename?.({ recoveryDirectory: recovery.directory });
  await assertProjectTargetCurrent(target);
  await assertProjectRecoveryCurrent(target, recovery);
  await rename(target.path, recoveryPath);
  const rootStats = await lstat(target.root);
  const directoryStats = await lstat(target.directory);
  const recoveryStats = await lstat(recovery.directory);
  const recovered = await lstat(recoveryPath);
  if (rootStats.isSymbolicLink() || directoryStats.isSymbolicLink() || !sameObject(target.rootStats, rootStats)
    || !sameObject(target.directoryStats, directoryStats) || recoveryStats.isSymbolicLink() || !recoveryStats.isDirectory()
    || !sameObject(recovery.directoryStats, recoveryStats) || recovered.isSymbolicLink() || !recovered.isFile()) {
    throw new Error("Project configuration changed during removal; captured file retained in recovery");
  }
  return recoveryPath;
}

function orderedHosts(value: HostId[]): HostId[] { return [...value].sort((left, right) => hostIds.indexOf(left) - hostIds.indexOf(right)); }

function installDependencies(value: UninstallDependencies): InstallDependencies {
  const result: InstallDependencies = {};
  if (value.beforeOwnedFileCapture !== undefined) result.beforeOwnedFileCapture = value.beforeOwnedFileCapture;
  if (value.afterOwnedFileCapture !== undefined) result.afterOwnedFileCapture = value.afterOwnedFileCapture;
  if (value.afterDestinationPublish !== undefined) result.afterDestinationPublish = value.afterDestinationPublish;
  if (value.beforeReceiptPublish !== undefined) result.beforeReceiptPublish = value.beforeReceiptPublish;
  return result;
}

export async function runUninstall(options: UninstallRequest, dependencies: UninstallDependencies = {}): Promise<UninstallResult> {
  const home = absolutePath(options.home ?? homedir(), "home directory");
  const result: UninstallResult = { removed: [], retainedModified: [], wouldRemove: [], removedProjectConfig: false, wouldRemoveProjectConfig: false, recoveryArtifacts: [] };
  const transactionDependencies = installDependencies(dependencies);
  const action = async (): Promise<UninstallResult> => {
    if (options.dryRun !== true) await recoverPendingHostIntegrationJournal(home);
    let receipt = await readInstallReceipt(home);
    if (receipt !== undefined) {
      const modifiedHosts = new Set<HostId>();
      for (const entry of receipt.files) {
        const destination = boundInstalledSkillPath(entry);
        await assertManagedPath(entry.configRoot, destination);
        const state = await fileState(destination);
        if (state.state !== "missing" && (state.state !== "regular" || sha256(state.content) !== entry.sha256)) modifiedHosts.add(entry.host);
      }
      for (const entry of [...receipt.files]) {
        if (entry.skillRoot !== skillRootForConfigRoot(entry.host, entry.configRoot)) throw new Error("Installation receipt is invalid");
        const destination = boundInstalledSkillPath(entry);
        await assertManagedPath(entry.configRoot, destination);
        if (modifiedHosts.has(entry.host)) { addHost(result.retainedModified, entry.host); continue; }
        const state = await fileState(destination);
        if (state.state === "missing") {
          if (options.dryRun) addHost(result.wouldRemove, entry.host);
          else { receipt = receiptWithout(receipt, entry); await writeInstallReceipt(home, receipt, transactionDependencies); addHost(result.removed, entry.host); }
          continue;
        }
        if (state.state !== "regular" || sha256(state.content) !== entry.sha256) { addHost(result.retainedModified, entry.host); continue; }
        if (options.dryRun) { addHost(result.wouldRemove, entry.host); continue; }
        const artifactPath = join(hostRecoveryDirectory(home, entry.configRoot), `${entry.logicalPath.split("/").join("--")}.${randomUUID()}.recovery`);
        const artifact = { host: entry.host, configRoot: entry.configRoot, skillRoot: entry.skillRoot, logicalPath: entry.logicalPath, originalSha256: entry.sha256, operation: "remove" as const, path: artifactPath };
        const next = createInstallReceipt(receipt.packageVersion, receiptWithout(receipt, entry).files, [...receipt.recovery, artifact]);
        const applied = await applyReceiptChange({ home, previous: receipt, next, host: entry.host, configRoot: entry.configRoot, skillRoot: entry.skillRoot, logicalPath: entry.logicalPath, destination, expectedHash: entry.sha256, replacement: undefined, replacementHash: undefined, recovery: artifact, dependencies: transactionDependencies });
        if (applied === "retained") { addPath(result.recoveryArtifacts, artifactPath); addHost(result.retainedModified, entry.host); continue; }
        try { await writeInstallReceipt(home, next, transactionDependencies); await clearHostIntegrationJournal(home); }
        catch (error) { await applied.rollback(); throw error; }
        receipt = next;
        addHost(result.removed, entry.host);
        addPath(result.recoveryArtifacts, artifactPath);
      }
    }
    if (options.removeProjectConfig === true) {
      const target = await projectConfigTarget(options.projectRoot ?? process.cwd());
      if (target !== undefined) {
        if (options.dryRun) result.wouldRemoveProjectConfig = true;
        else { const recovery = await removeProjectConfig(target, dependencies); result.removedProjectConfig = true; addPath(result.recoveryArtifacts, recovery); }
      }
    }
    result.removed = orderedHosts(result.removed);
    result.retainedModified = orderedHosts(result.retainedModified);
    result.wouldRemove = orderedHosts(result.wouldRemove);
    return result;
  };
  return options.dryRun === true ? action() : withHostIntegrationLock(home, action);
}
