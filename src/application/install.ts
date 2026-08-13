import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

export const hostIds = ["codex", "claude", "gemini"] as const;
export type HostId = (typeof hostIds)[number];

const hostSkillDirectories: Record<HostId, readonly string[]> = {
  codex: [".codex", "skills", "the-three-aimigos"],
  claude: [".claude", "skills", "the-three-aimigos"],
  gemini: [".gemini", "skills", "the-three-aimigos"]
};
const receiptDirectory = [".three-aimigos"] as const;
const receiptFileName = "host-integration-receipt.json";

interface ReceiptFile {
  host: HostId;
  path: string;
  packageVersion: string;
  sha256: string;
}

export interface InstallReceipt {
  schemaVersion: 1;
  packageVersion: string;
  files: ReceiptFile[];
}

export interface InstallRequest {
  home?: string;
  hosts: readonly HostId[];
  dryRun?: boolean;
  packageRoot?: string;
  sourceSkillPath?: string;
  packageVersion: string;
}

export interface InstallResult {
  installed: HostId[];
  updated: HostId[];
  refusedUnowned: HostId[];
  retainedModified: HostId[];
  wouldInstall: HostId[];
}

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function absolutePath(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0") || !isAbsolute(value)) throw new Error(`Invalid ${label}`);
  return resolve(value);
}

function assertInside(base: string, candidate: string): void {
  const candidateRelative = relative(base, candidate);
  if (candidateRelative === "" || candidateRelative === ".." || candidateRelative.startsWith(`..${sep}`) || isAbsolute(candidateRelative)) {
    throw new Error("Unsafe managed path");
  }
}

export async function assertManagedPath(home: string, path: string): Promise<void> {
  const normalizedHome = absolutePath(home, "home directory");
  const normalizedPath = absolutePath(path, "managed path");
  assertInside(normalizedHome, normalizedPath);
  const homeStats = await lstat(normalizedHome).catch((error: unknown) => {
    throw isCode(error, "ENOENT") ? new Error("Home directory is unavailable") : error;
  });
  if (homeStats.isSymbolicLink()) throw new Error("Refusing symbolic-link home directory");
  let current = normalizedHome;
  for (const component of relative(normalizedHome, normalizedPath).split(sep)) {
    current = join(current, component);
    try {
      if ((await lstat(current)).isSymbolicLink()) throw new Error("Refusing symbolic-link managed path");
    } catch (error) {
      if (isCode(error, "ENOENT")) return;
      throw error;
    }
  }
}

async function readExistingRegularFile(path: string, invalidMessage: string): Promise<Buffer | undefined> {
  try {
    const metadata = await lstat(path);
    if (metadata.isSymbolicLink() || !metadata.isFile()) throw new Error(invalidMessage);
    return await readFile(path);
  } catch (error) {
    if (isCode(error, "ENOENT")) return undefined;
    throw error;
  }
}

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function validHost(value: unknown): value is HostId {
  return typeof value === "string" && (hostIds as readonly string[]).includes(value);
}

function normalizeHosts(value: unknown): HostId[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("Invalid install hosts");
  const hosts: HostId[] = [];
  for (const host of value) {
    if (!validHost(host)) throw new Error("Invalid install hosts");
    if (!hosts.includes(host)) hosts.push(host);
  }
  return hosts;
}

function skillRelativePath(host: HostId): string {
  return join(...hostSkillDirectories[host], "SKILL.md");
}

export function installedSkillPath(home: string, host: HostId): string {
  return join(absolutePath(home, "home directory"), skillRelativePath(host));
}

export function installReceiptPath(home: string): string {
  return join(absolutePath(home, "home directory"), ...receiptDirectory, receiptFileName);
}

export function canonicalSkillPath(packageRoot: string): string {
  return join(absolutePath(packageRoot, "package root"), "skills", "the-three-aimigos", "SKILL.md");
}

function expectedReceiptPath(host: HostId): string {
  return skillRelativePath(host);
}

function validateReceipt(value: unknown): InstallReceipt {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Installation receipt is invalid");
  const receipt = value as Record<string, unknown>;
  const packageVersion = receipt.packageVersion;
  const receiptFiles = receipt.files;
  if (receipt.schemaVersion !== 1 || typeof packageVersion !== "string" || packageVersion.length === 0 || !Array.isArray(receiptFiles)) {
    throw new Error("Installation receipt is invalid");
  }
  const seen = new Set<HostId>();
  const files: ReceiptFile[] = [];
  for (const file of receiptFiles) {
    if (file === null || typeof file !== "object" || Array.isArray(file)) throw new Error("Installation receipt is invalid");
    const candidate = file as Record<string, unknown>;
    const host = candidate.host;
    const filePackageVersion = candidate.packageVersion;
    const fileHash = candidate.sha256;
    if (!validHost(host) || seen.has(host) || candidate.path !== expectedReceiptPath(host)
      || typeof filePackageVersion !== "string" || filePackageVersion.length === 0
      || typeof fileHash !== "string" || !/^[a-f0-9]{64}$/.test(fileHash)) {
      throw new Error("Installation receipt is invalid");
    }
    seen.add(host);
    files.push({ host, path: candidate.path, packageVersion: filePackageVersion, sha256: fileHash });
  }
  return { schemaVersion: 1, packageVersion, files };
}

export async function readInstallReceipt(home: string): Promise<InstallReceipt | undefined> {
  const path = installReceiptPath(home);
  await assertManagedPath(home, path);
  const contents = await readExistingRegularFile(path, "Installation receipt is invalid");
  return contents === undefined ? undefined : validateReceipt(JSON.parse(contents.toString("utf8")) as unknown);
}

async function ensureManagedDirectory(home: string, directory: string): Promise<void> {
  await assertManagedPath(home, directory);
  await mkdir(directory, { recursive: true, mode: 0o700 });
  await assertManagedPath(home, directory);
}

async function writeManagedFile(home: string, path: string, value: Buffer, replaceExisting: boolean): Promise<void> {
  const directory = dirname(path);
  await ensureManagedDirectory(home, directory);
  await assertManagedPath(home, path);
  const temporary = join(directory, `.three-aimigos-${randomUUID()}.tmp`);
  await writeFile(temporary, value, { mode: 0o600, flag: "wx" });
  try {
    if (replaceExisting) await rename(temporary, path);
    else await link(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
}

async function writeReceipt(home: string, receipt: InstallReceipt, replaceExisting: boolean): Promise<void> {
  const content = Buffer.from(`${JSON.stringify(receipt, null, 2)}\n`, "utf8");
  await writeManagedFile(home, installReceiptPath(home), content, replaceExisting);
}

function sourcePath(options: InstallRequest): string {
  if (options.sourceSkillPath !== undefined) return absolutePath(options.sourceSkillPath, "source skill path");
  if (options.packageRoot === undefined) throw new Error("Package root is required");
  return canonicalSkillPath(options.packageRoot);
}

export async function runInstall(options: InstallRequest): Promise<InstallResult> {
  const home = absolutePath(options.home ?? homedir(), "home directory");
  const hosts = normalizeHosts(options.hosts);
  if (typeof options.packageVersion !== "string" || options.packageVersion.length === 0 || options.packageVersion.includes("\0")) throw new Error("Invalid package version");
  const dryRun = options.dryRun === true;
  const source = sourcePath(options);
  const sourceContent = await readExistingRegularFile(source, "Canonical skill is unavailable");
  if (sourceContent === undefined) throw new Error("Canonical skill is unavailable");
  const sourceHash = sha256(sourceContent);
  const currentReceipt = await readInstallReceipt(home);
  const receiptFiles = new Map(currentReceipt?.files.map(file => [file.host, file]) ?? []);
  const result: InstallResult = { installed: [], updated: [], refusedUnowned: [], retainedModified: [], wouldInstall: [] };
  const planned: { host: HostId; path: string; replaces: boolean; installed: boolean }[] = [];

  for (const host of hosts) {
    const path = installedSkillPath(home, host);
    await assertManagedPath(home, path);
    const existing = await readExistingRegularFile(path, "Managed skill is not a regular file");
    const receiptEntry = receiptFiles.get(host);
    if (existing === undefined) {
      planned.push({ host, path, replaces: false, installed: true });
    } else if (receiptEntry === undefined) {
      result.refusedUnowned.push(host);
    } else if (sha256(existing) !== receiptEntry.sha256) {
      result.retainedModified.push(host);
    } else {
      planned.push({ host, path, replaces: true, installed: false });
    }
  }

  if (dryRun) {
    result.wouldInstall.push(...planned.map(item => item.host));
    return result;
  }
  for (const item of planned) {
    await writeManagedFile(home, item.path, sourceContent, item.replaces);
    receiptFiles.set(item.host, { host: item.host, path: expectedReceiptPath(item.host), packageVersion: options.packageVersion, sha256: sourceHash });
    if (item.installed) result.installed.push(item.host);
    else result.updated.push(item.host);
  }
  if (planned.length > 0) {
    await writeReceipt(home, { schemaVersion: 1, packageVersion: options.packageVersion, files: [...receiptFiles.values()] }, currentReceipt !== undefined);
  }
  return result;
}
