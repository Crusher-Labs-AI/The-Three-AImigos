import { createHash } from "node:crypto";
import { lstat, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { isAbsolute, resolve } from "node:path";
import { configPath } from "../config/paths.js";
import { assertManagedPath, installReceiptPath, installedSkillPath, readInstallReceipt, type HostId } from "./install.js";

export interface UninstallRequest {
  home?: string;
  projectRoot?: string;
  dryRun?: boolean;
  removeProjectConfig?: boolean;
}

export interface UninstallResult {
  removed: HostId[];
  retainedModified: HostId[];
  wouldRemove: HostId[];
  removedProjectConfig: boolean;
  wouldRemoveProjectConfig: boolean;
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function absolutePath(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0") || !isAbsolute(value)) throw new Error(`Invalid ${label}`);
  return resolve(value);
}

type ManagedFileState = { state: "missing" } | { state: "modified" } | { state: "present"; sha256: string };

async function managedFileState(path: string): Promise<ManagedFileState> {
  try {
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink() || !metadata.isFile()) return { state: "modified" };
    return { state: "present", sha256: createHash("sha256").update(await readFile(path)).digest("hex") };
  } catch (error) {
    if (isCode(error, "ENOENT")) return { state: "missing" };
    throw error;
  }
}

export async function runUninstall(options: UninstallRequest): Promise<UninstallResult> {
  const home = absolutePath(options.home ?? homedir(), "home directory");
  const projectRoot = absolutePath(options.projectRoot ?? process.cwd(), "project root");
  const dryRun = options.dryRun === true;
  const removeProjectConfig = options.removeProjectConfig === true;
  const result: UninstallResult = { removed: [], retainedModified: [], wouldRemove: [], removedProjectConfig: false, wouldRemoveProjectConfig: false };
  const receipt = await readInstallReceipt(home);
  const remaining: NonNullable<typeof receipt>["files"] = [];

  for (const entry of receipt?.files ?? []) {
    const path = installedSkillPath(home, entry.host);
    await assertManagedPath(home, path);
    const current = await managedFileState(path);
    if (current.state === "missing") continue;
    if (current.state === "modified" || current.sha256 !== entry.sha256) {
      result.retainedModified.push(entry.host);
      remaining.push(entry);
    } else if (dryRun) {
      result.wouldRemove.push(entry.host);
    } else {
      await rm(path, { force: false });
      result.removed.push(entry.host);
    }
  }

  const projectConfigPath = configPath(projectRoot);
  if (removeProjectConfig) {
    try {
      await lstat(projectConfigPath);
      if (dryRun) result.wouldRemoveProjectConfig = true;
      else { await rm(projectConfigPath, { force: false }); result.removedProjectConfig = true; }
    } catch (error) {
      if (!isCode(error, "ENOENT")) throw error;
    }
  }

  if (!dryRun && receipt !== undefined) {
    const receiptPath = installReceiptPath(home);
    await assertManagedPath(home, receiptPath);
    if (remaining.length === 0) await rm(receiptPath, { force: false });
    else await writeFile(receiptPath, `${JSON.stringify({ ...receipt, files: remaining }, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  }
  return result;
}
