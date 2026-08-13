import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, open, readdir, rename, rm, writeFile } from "node:fs/promises";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isProxy } from "node:util/types";
import { lock as lockFile } from "proper-lockfile";

export const hostIds = ["codex", "claude", "gemini"] as const;
export type HostId = (typeof hostIds)[number];

const receiptDirectory = ".three-aimigos";
const receiptFileName = "host-integration-receipt.json";
const journalFileName = "host-integration-journal.json";
const lockFileName = "host-integration-lock";
const recoveryDirectoryName = "host-integration-recovery";

export interface ReceiptFile {
  host: HostId;
  configRoot: string;
  skillRoot: string;
  logicalPath: string;
  packageVersion: string;
  sha256: string;
}

export interface RecoveryArtifact {
  host: HostId;
  configRoot: string;
  skillRoot: string;
  logicalPath: string;
  originalSha256: string;
  operation: "replace" | "remove";
  path: string;
}

export interface InstallReceipt {
  schemaVersion: 3;
  packageVersion: string;
  files: ReceiptFile[];
  recovery: RecoveryArtifact[];
}

export interface InstallEnvironment {
  CODEX_HOME?: string | undefined;
  CLAUDE_CONFIG_DIR?: string | undefined;
  GEMINI_CLI_HOME?: string | undefined;
}

export interface InstallRequest {
  home?: string;
  hosts: readonly HostId[];
  dryRun?: boolean;
  packageRoot?: string;
  sourceSkillDirectory?: string;
  sourceSkillPath?: string;
  packageVersion: string;
  environment?: InstallEnvironment;
}

export interface InstallDependencies {
  beforeSourceFileRead?: (file: { logicalPath: string; path: string }) => Promise<void>;
  beforeOwnedFileCapture?: (file: { host: HostId; logicalPath: string; path: string; recoveryPath: string }) => Promise<void>;
  afterOwnedFileCapture?: (file: { host: HostId; logicalPath: string; path: string; recoveryPath: string }) => Promise<void>;
  beforeDestinationPublish?: (file: { host: HostId; logicalPath: string; path: string }) => Promise<void>;
  afterDestinationPublish?: (file: { host: HostId; logicalPath: string; path: string }) => Promise<void>;
  beforeReceiptPublish?: () => Promise<void>;
}

export interface InstallResult {
  installed: HostId[];
  updated: HostId[];
  refusedUnowned: HostId[];
  retainedModified: HostId[];
  wouldInstall: HostId[];
  recoveryArtifacts: string[];
}

export interface ReceiptChange {
  home: string;
  previous: InstallReceipt;
  next: InstallReceipt;
  host: HostId;
  configRoot: string;
  skillRoot: string;
  logicalPath: string;
  destination: string;
  expectedHash: string | undefined;
  replacement: Buffer | undefined;
  replacementHash: string | undefined;
  recovery: RecoveryArtifact | undefined;
  dependencies?: InstallDependencies;
}

interface SourceFile { logicalPath: string; content: Buffer; sha256: string; }
interface PlannedFile { source: SourceFile; path: string; expectedHash: string | undefined; }
interface PlannedRemoval { entry: ReceiptFile; path: string; }
interface HostPlan {
  host: HostId;
  configRoot: string;
  skillRoot: string;
  files: PlannedFile[];
  removals: PlannedRemoval[];
  unowned: boolean;
  modified: boolean;
}
interface AppliedChange { recovery: RecoveryArtifact | undefined; rollback(): Promise<void>; }
interface ManagedRootSnapshot {
  configRoot: string;
  configRootStats: Stats;
  skillRoot: string;
  skillRootStats: Stats;
}
interface HostIntegrationJournal {
  schemaVersion: 1;
  previous: InstallReceipt;
  next: InstallReceipt;
  destination: {
    configRoot: string;
    path: string;
    beforeSha256: string | null;
    afterSha256: string | null;
    recovery?: RecoveryArtifact | undefined;
    rollbackRecovery?: RecoveryArtifact | undefined;
  };
}
type FileState = { state: "missing" } | { state: "not-regular" } | { state: "regular"; content: Buffer; stats: Stats };

function isCode(error: unknown, code: string): boolean {
  return typeof error === "object" && error !== null && "code" in error && error.code === code;
}

function absolutePath(value: unknown, label: string): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0") || !isAbsolute(value)) throw new Error(`Invalid ${label}`);
  return resolve(value);
}

function assertInside(base: string, candidate: string): void {
  const value = relative(base, candidate);
  if (value === "" || value === ".." || value.startsWith(`..${sep}`) || isAbsolute(value)) throw new Error("Unsafe managed path");
}

function sameIdentity(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.birthtimeMs === right.birthtimeMs && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
}

function sameObject(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.birthtimeMs === right.birthtimeMs;
}

function sha256(value: Buffer): string { return createHash("sha256").update(value).digest("hex"); }
function validHash(value: unknown): value is string { return typeof value === "string" && /^[a-f0-9]{64}$/.test(value); }
function validHost(value: unknown): value is HostId { return typeof value === "string" && (hostIds as readonly string[]).includes(value); }
function addHost(target: HostId[], host: HostId): void { if (!target.includes(host)) target.push(host); }
function addPath(target: string[], path: string): void { if (!target.includes(path)) target.push(path); }

function normalizeHosts(value: unknown): HostId[] {
  if (!Array.isArray(value) || value.length === 0) throw new Error("Invalid install hosts");
  const hosts: HostId[] = [];
  for (const host of value) {
    if (!validHost(host)) throw new Error("Invalid install hosts");
    addHost(hosts, host);
  }
  return hosts;
}

export function normalizeLogicalPath(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0") || value.includes("\\") || isAbsolute(value)) throw new Error("Invalid logical skill path");
  const parts = value.split("/");
  if (parts.some(part => part.length === 0 || part === "." || part === "..")) throw new Error("Invalid logical skill path");
  return parts.join("/");
}

function logicalPath(root: string, path: string): string {
  const value = relative(root, path);
  if (value === "" || value === ".." || value.startsWith(`..${sep}`) || isAbsolute(value)) throw new Error("Canonical skill escapes its root");
  return normalizeLogicalPath(value.split(sep).join("/"));
}

function environmentValue(environment: InstallEnvironment | undefined, name: keyof InstallEnvironment): string | undefined {
  if (environment === undefined) return undefined;
  const value = environment as unknown;
  if (value === null || typeof value !== "object" || isProxy(value)) throw new Error("Invalid installation environment");
  let descriptor: PropertyDescriptor | undefined;
  try { descriptor = Object.getOwnPropertyDescriptor(value, name); } catch { throw new Error("Invalid installation environment"); }
  if (descriptor === undefined) return undefined;
  if (!("value" in descriptor) || (descriptor.value !== undefined && typeof descriptor.value !== "string")) throw new Error(`Invalid ${name}`);
  return descriptor.value === undefined ? undefined : absolutePath(descriptor.value, name);
}

export function hostConfigRoot(home: string, host: HostId, environment?: InstallEnvironment): string {
  const normalizedHome = absolutePath(home, "home directory");
  if (host === "codex") return environmentValue(environment, "CODEX_HOME") ?? join(normalizedHome, ".codex");
  if (host === "claude") return environmentValue(environment, "CLAUDE_CONFIG_DIR") ?? join(normalizedHome, ".claude");
  return environmentValue(environment, "GEMINI_CLI_HOME") ?? normalizedHome;
}

export function skillRootForConfigRoot(host: HostId, configRoot: string): string {
  const root = absolutePath(configRoot, "host config root");
  return host === "gemini" ? join(root, ".gemini", "skills", "the-three-aimigos") : join(root, "skills", "the-three-aimigos");
}

export function hostSkillDirectory(home: string, host: HostId, environment?: InstallEnvironment): string {
  return skillRootForConfigRoot(host, hostConfigRoot(home, host, environment));
}

export function installedSkillPath(home: string, host: HostId, path: string = "SKILL.md", environment?: InstallEnvironment): string {
  const logical = normalizeLogicalPath(path);
  return join(hostSkillDirectory(home, host, environment), ...logical.split("/"));
}

export function boundInstalledSkillPath(entry: Pick<ReceiptFile, "configRoot" | "host" | "skillRoot" | "logicalPath">): string {
  const expected = skillRootForConfigRoot(entry.host, entry.configRoot);
  if (resolve(entry.skillRoot) !== expected) throw new Error("Installation receipt is invalid");
  return join(expected, ...normalizeLogicalPath(entry.logicalPath).split("/"));
}

export function installReceiptPath(home: string): string { return join(absolutePath(home, "home directory"), receiptDirectory, receiptFileName); }
export function hostIntegrationJournalPath(home: string): string { return join(absolutePath(home, "home directory"), receiptDirectory, journalFileName); }
export function hostRecoveryDirectory(_home: string, configRoot: string): string { return join(absolutePath(configRoot, "host config root"), receiptDirectory, recoveryDirectoryName); }
export function canonicalSkillDirectory(packageRoot: string): string { return join(absolutePath(packageRoot, "package root"), "skills", "the-three-aimigos"); }
export function canonicalSkillPath(packageRoot: string): string { return join(canonicalSkillDirectory(packageRoot), "SKILL.md"); }

export async function assertManagedPath(root: string, path: string): Promise<void> {
  const normalizedRoot = absolutePath(root, "managed root");
  const normalizedPath = absolutePath(path, "managed path");
  assertInside(normalizedRoot, normalizedPath);
  let rootStats: Stats;
  try { rootStats = await lstat(normalizedRoot); }
  catch (error) { if (isCode(error, "ENOENT")) return; throw error; }
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) throw new Error("Refusing symbolic-link managed root");
  let current = normalizedRoot;
  for (const component of relative(normalizedRoot, normalizedPath).split(sep)) {
    current = join(current, component);
    try {
      const metadata = await lstat(current);
      if (metadata.isSymbolicLink()) throw new Error("Refusing symbolic-link managed path");
      if (current !== normalizedPath && !metadata.isDirectory()) throw new Error("Managed path parent is not a directory");
    } catch (error) { if (isCode(error, "ENOENT")) return; throw error; }
  }
}

async function ensureRootDirectory(root: string): Promise<void> {
  const normalized = absolutePath(root, "managed root");
  try {
    const state = await lstat(normalized);
    if (state.isSymbolicLink() || !state.isDirectory()) throw new Error("Refusing symbolic-link managed root");
  } catch (error) {
    if (!isCode(error, "ENOENT")) throw error;
    await mkdir(normalized, { recursive: true, mode: 0o700 });
    const state = await lstat(normalized);
    if (state.isSymbolicLink() || !state.isDirectory()) throw new Error("Refusing symbolic-link managed root", { cause: error });
  }
}

async function ensureManagedDirectory(root: string, directory: string): Promise<void> {
  const normalizedRoot = absolutePath(root, "managed root");
  const normalizedDirectory = absolutePath(directory, "managed directory");
  assertInside(normalizedRoot, normalizedDirectory);
  await ensureRootDirectory(normalizedRoot);
  let current = normalizedRoot;
  for (const component of relative(normalizedRoot, normalizedDirectory).split(sep)) {
    current = join(current, component);
    try {
      const state = await lstat(current);
      if (state.isSymbolicLink() || !state.isDirectory()) throw new Error("Refusing symbolic-link managed path");
    } catch (error) {
      if (!isCode(error, "ENOENT")) throw error;
      await mkdir(current, { mode: 0o700 });
      const state = await lstat(current);
      if (state.isSymbolicLink() || !state.isDirectory()) throw new Error("Refusing symbolic-link managed path", { cause: error });
    }
  }
}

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
    if (named.isSymbolicLink() || !named.isFile()) return { state: "not-regular" };
    if (!sameIdentity(before, after) || !sameIdentity(after, named)) throw new Error("File changed while reading");
    return { state: "regular", content, stats: after };
  } finally { await handle.close(); }
}

async function sourceSnapshot(root: string, dependencies: InstallDependencies): Promise<SourceFile[]> {
  const sourceRoot = absolutePath(root, "source skill directory");
  let rootStats: Stats;
  try { rootStats = await lstat(sourceRoot); }
  catch (error) { throw isCode(error, "ENOENT") ? new Error("Canonical skill is unavailable") : error; }
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) throw new Error("Canonical skill contains an unsafe path");
  const files: SourceFile[] = [];
  const visit = async (directory: string): Promise<void> => {
    const beforeDirectory = await lstat(directory);
    if (beforeDirectory.isSymbolicLink() || !beforeDirectory.isDirectory()) throw new Error("Canonical skill contains an unsafe path");
    const entries = await readdir(directory, { withFileTypes: true });
    const afterDirectory = await lstat(directory);
    if (!sameIdentity(beforeDirectory, afterDirectory)) throw new Error("Canonical skill contains an unsafe path");
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const path = join(directory, entry.name);
      assertInside(sourceRoot, path);
      const metadata = await lstat(path);
      if (metadata.isSymbolicLink()) throw new Error("Canonical skill contains an unsafe path");
      if (metadata.isDirectory()) { await visit(path); continue; }
      if (!metadata.isFile()) throw new Error("Canonical skill contains an unsafe path");
      const name = logicalPath(sourceRoot, path);
      await dependencies.beforeSourceFileRead?.({ logicalPath: name, path });
      const state = await fileState(path);
      if (state.state !== "regular") throw new Error("Canonical skill contains an unsafe path");
      files.push({ logicalPath: name, content: state.content, sha256: sha256(state.content) });
    }
    const finalDirectory = await lstat(directory);
    if (!sameIdentity(beforeDirectory, finalDirectory)) throw new Error("Canonical skill contains an unsafe path");
  };
  await visit(sourceRoot);
  const finalRoot = await lstat(sourceRoot);
  if (!sameIdentity(rootStats, finalRoot) || !files.some(file => file.logicalPath === "SKILL.md")) throw new Error("Canonical skill is unavailable");
  return files;
}

function sourceDirectory(options: InstallRequest): string {
  if (options.sourceSkillDirectory !== undefined && options.sourceSkillPath !== undefined) throw new Error("Specify one source skill location");
  if (options.sourceSkillDirectory !== undefined) return absolutePath(options.sourceSkillDirectory, "source skill directory");
  if (options.sourceSkillPath !== undefined) {
    const path = absolutePath(options.sourceSkillPath, "source skill path");
    if (path !== join(dirname(path), "SKILL.md")) throw new Error("Invalid source skill path");
    return dirname(path);
  }
  if (options.packageRoot === undefined) throw new Error("Package root is required");
  return canonicalSkillDirectory(options.packageRoot);
}

function receiptKey(file: Pick<ReceiptFile, "host" | "configRoot" | "logicalPath">): string {
  return `${file.host}\0${resolve(file.configRoot)}\0${file.logicalPath}`;
}

function parseReceiptFiles(value: unknown): ReceiptFile[] {
  if (!Array.isArray(value)) throw new Error("Installation receipt is invalid");
  const files: ReceiptFile[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) throw new Error("Installation receipt is invalid");
    const file = item as Record<string, unknown>;
    if (!validHost(file.host) || typeof file.packageVersion !== "string" || file.packageVersion.length === 0 || !validHash(file.sha256)) throw new Error("Installation receipt is invalid");
    const configRoot = absolutePath(file.configRoot, "receipt config root");
    const skillRoot = absolutePath(file.skillRoot, "receipt skill root");
    const logicalPath = normalizeLogicalPath(file.logicalPath);
    if (skillRoot !== skillRootForConfigRoot(file.host, configRoot)) throw new Error("Installation receipt is invalid");
    const parsed: ReceiptFile = { host: file.host, configRoot, skillRoot, logicalPath, packageVersion: file.packageVersion, sha256: file.sha256 };
    const key = receiptKey(parsed);
    if (seen.has(key)) throw new Error("Installation receipt is invalid");
    seen.add(key); files.push(parsed);
  }
  return files;
}

function parseRecovery(value: unknown): RecoveryArtifact[] {
  if (!Array.isArray(value)) throw new Error("Installation receipt is invalid");
  const result: RecoveryArtifact[] = [];
  const seen = new Set<string>();
  for (const item of value) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) throw new Error("Installation receipt is invalid");
    const artifact = item as Record<string, unknown>;
    if (!validHost(artifact.host) || !validHash(artifact.originalSha256) || (artifact.operation !== "replace" && artifact.operation !== "remove")) throw new Error("Installation receipt is invalid");
    const configRoot = absolutePath(artifact.configRoot, "receipt config root");
    const skillRoot = absolutePath(artifact.skillRoot, "receipt skill root");
    const logicalPath = normalizeLogicalPath(artifact.logicalPath);
    const path = absolutePath(artifact.path, "receipt recovery path");
    if (skillRoot !== skillRootForConfigRoot(artifact.host, configRoot)) throw new Error("Installation receipt is invalid");
    assertInside(hostRecoveryDirectory(configRoot, configRoot), path);
    if (seen.has(path)) throw new Error("Installation receipt is invalid");
    seen.add(path);
    result.push({ host: artifact.host, configRoot, skillRoot, logicalPath, originalSha256: artifact.originalSha256, operation: artifact.operation, path });
  }
  return result;
}

function validateReceipt(value: unknown): InstallReceipt {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Installation receipt is invalid");
  const receipt = value as Record<string, unknown>;
  if (receipt.schemaVersion === 1 || receipt.schemaVersion === 2) throw new Error("Installation receipt requires repair");
  if (receipt.schemaVersion !== 3 || typeof receipt.packageVersion !== "string" || receipt.packageVersion.length === 0) throw new Error("Installation receipt is invalid");
  return { schemaVersion: 3, packageVersion: receipt.packageVersion, files: parseReceiptFiles(receipt.files), recovery: parseRecovery(receipt.recovery) };
}

export async function readInstallReceipt(home: string): Promise<InstallReceipt | undefined> {
  const path = installReceiptPath(home);
  await assertManagedPath(home, path);
  const state = await fileState(path);
  if (state.state === "missing") return undefined;
  if (state.state !== "regular") throw new Error("Installation receipt is invalid");
  try { return validateReceipt(JSON.parse(state.content.toString("utf8")) as unknown); }
  catch (error) {
    if (error instanceof Error && (error.message === "Installation receipt is invalid" || error.message === "Installation receipt requires repair")) throw error;
    throw new Error("Installation receipt is invalid", { cause: error });
  }
}

export function createInstallReceipt(packageVersion: string, files: Iterable<ReceiptFile>, recovery: Iterable<RecoveryArtifact> = []): InstallReceipt {
  const ordered = [...files].sort((left, right) => {
    const hostOrder = hostIds.indexOf(left.host) - hostIds.indexOf(right.host);
    if (hostOrder !== 0) return hostOrder;
    if (left.configRoot !== right.configRoot) return left.configRoot.localeCompare(right.configRoot);
    if (left.logicalPath === "SKILL.md") return right.logicalPath === "SKILL.md" ? 0 : -1;
    if (right.logicalPath === "SKILL.md") return 1;
    return left.logicalPath.localeCompare(right.logicalPath);
  });
  const artifacts = [...recovery].sort((left, right) => left.path.localeCompare(right.path));
  return validateReceipt({ schemaVersion: 3, packageVersion, files: ordered, recovery: artifacts });
}

function addRecovery(receipt: InstallReceipt, artifact: RecoveryArtifact | undefined): InstallReceipt {
  return artifact === undefined || receipt.recovery.some(item => item.path === artifact.path)
    ? receipt
    : createInstallReceipt(receipt.packageVersion, receipt.files, [...receipt.recovery, artifact]);
}

async function syncDirectory(directory: string): Promise<void> {
  try { const handle = await open(directory, "r"); try { await handle.sync(); } finally { await handle.close(); } }
  catch (error) { if (!isCode(error, "EISDIR") && !isCode(error, "EINVAL") && !isCode(error, "EPERM") && !isCode(error, "EACCES")) throw error; }
}

async function writeAtomic(path: string, value: Buffer): Promise<void> {
  const directory = dirname(path);
  const temporary = join(directory, `.three-aimigos-${randomUUID()}.tmp`);
  const handle = await open(temporary, "wx", 0o600);
  try { await handle.writeFile(value); await handle.sync(); } finally { await handle.close(); }
  try { await rename(temporary, path); await syncDirectory(directory); }
  finally { await rm(temporary, { force: true }); }
}

export async function writeInstallReceipt(home: string, receipt: InstallReceipt, dependencies: Pick<InstallDependencies, "beforeReceiptPublish"> = {}): Promise<void> {
  const normalizedHome = absolutePath(home, "home directory");
  const normalized = validateReceipt(receipt);
  const path = installReceiptPath(normalizedHome);
  await ensureManagedDirectory(normalizedHome, dirname(path));
  await assertManagedPath(normalizedHome, path);
  await dependencies.beforeReceiptPublish?.();
  await assertManagedPath(normalizedHome, path);
  await writeAtomic(path, Buffer.from(`${JSON.stringify(normalized, null, 2)}\n`, "utf8"));
}

function validateJournal(value: unknown): HostIntegrationJournal {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Installation journal is invalid");
  const journal = value as Record<string, unknown>;
  if (journal.schemaVersion !== 1 || journal.destination === null || typeof journal.destination !== "object" || Array.isArray(journal.destination)) throw new Error("Installation journal is invalid");
  const destination = journal.destination as Record<string, unknown>;
  const configRoot = absolutePath(destination.configRoot, "journal config root");
  const path = absolutePath(destination.path, "journal destination");
  assertInside(configRoot, path);
  const beforeSha256 = destination.beforeSha256 === null ? null : validHash(destination.beforeSha256) ? destination.beforeSha256 : undefined;
  const afterSha256 = destination.afterSha256 === null ? null : validHash(destination.afterSha256) ? destination.afterSha256 : undefined;
  if (beforeSha256 === undefined || afterSha256 === undefined) throw new Error("Installation journal is invalid");
  const recovery = destination.recovery === undefined ? undefined : parseRecovery([destination.recovery])[0];
  const rollbackRecovery = destination.rollbackRecovery === undefined ? undefined : parseRecovery([destination.rollbackRecovery])[0];
  return { schemaVersion: 1, previous: validateReceipt(journal.previous), next: validateReceipt(journal.next), destination: { configRoot, path, beforeSha256, afterSha256, recovery, rollbackRecovery } };
}

async function writeJournal(home: string, journal: HostIntegrationJournal): Promise<void> {
  const path = hostIntegrationJournalPath(home);
  await ensureManagedDirectory(home, dirname(path));
  await assertManagedPath(home, path);
  await writeAtomic(path, Buffer.from(`${JSON.stringify(validateJournal(journal), null, 2)}\n`, "utf8"));
}

export async function clearHostIntegrationJournal(home: string): Promise<void> {
  const path = hostIntegrationJournalPath(home);
  await assertManagedPath(home, path);
  await rm(path, { force: true });
  await syncDirectory(dirname(path));
}

function stateMatches(state: FileState, hash: string | null): boolean {
  return hash === null ? state.state === "missing" : state.state === "regular" && sha256(state.content) === hash;
}

export async function recoverPendingHostIntegrationJournal(home: string): Promise<void> {
  const path = hostIntegrationJournalPath(home);
  await assertManagedPath(home, path);
  const state = await fileState(path);
  if (state.state === "missing") return;
  if (state.state !== "regular") throw new Error("Installation journal is invalid");
  let journal: HostIntegrationJournal;
  try { journal = validateJournal(JSON.parse(state.content.toString("utf8")) as unknown); }
  catch { throw new Error("Installation journal is invalid"); }
  await assertManagedPath(journal.destination.configRoot, journal.destination.path);
  const destination = await fileState(journal.destination.path);
  if (stateMatches(destination, journal.destination.afterSha256)) {
    await writeInstallReceipt(home, journal.next);
    await clearHostIntegrationJournal(home);
    return;
  }
  if (stateMatches(destination, journal.destination.beforeSha256)) {
    let fallback = journal.previous;
    for (const artifact of [journal.destination.recovery, journal.destination.rollbackRecovery]) {
      if (artifact === undefined) continue;
      await assertManagedPath(journal.destination.configRoot, artifact.path);
      const recovered = await fileState(artifact.path);
      if (recovered.state === "regular") fallback = addRecovery(fallback, artifact);
    }
    await writeInstallReceipt(home, fallback);
    await clearHostIntegrationJournal(home);
    return;
  }
  throw new Error("Installation journal requires manual recovery");
}

export async function withHostIntegrationLock<T>(home: string, action: () => Promise<T>): Promise<T> {
  const normalizedHome = absolutePath(home, "home directory");
  const directory = join(normalizedHome, receiptDirectory);
  await ensureManagedDirectory(normalizedHome, directory);
  const anchor = join(directory, lockFileName);
  await assertManagedPath(normalizedHome, anchor);
  const state = await fileState(anchor);
  if (state.state === "missing") {
    try { await writeFile(anchor, "\n", { encoding: "utf8", mode: 0o600, flag: "wx" }); }
    catch (error) {
      if (!isCode(error, "EEXIST")) throw error;
      if ((await fileState(anchor)).state !== "regular") throw new Error("Installation lock is invalid", { cause: error });
    }
  } else if (state.state !== "regular") throw new Error("Installation lock is invalid");
  const release = await lockFile(anchor, { realpath: false, stale: 30_000, update: 10_000, retries: { retries: 2, factor: 1, minTimeout: 25, maxTimeout: 25 } });
  try { return await action(); } finally { try { await release(); } catch { /* Stale locks are recoverable. */ } }
}

async function prepareDestination(configRoot: string, skillRoot: string, path: string): Promise<void> {
  await ensureRootDirectory(configRoot);
  await ensureManagedDirectory(configRoot, skillRoot);
  if (dirname(path) !== skillRoot) await ensureManagedDirectory(skillRoot, dirname(path));
  await assertManagedPath(configRoot, path);
}

async function managedRootSnapshot(configRoot: string, skillRoot: string, destination: string): Promise<ManagedRootSnapshot> {
  await assertManagedPath(configRoot, destination);
  const configRootStats = await lstat(configRoot);
  const skillRootStats = await lstat(skillRoot);
  if (configRootStats.isSymbolicLink() || !configRootStats.isDirectory() || skillRootStats.isSymbolicLink() || !skillRootStats.isDirectory()) {
    throw new Error("Managed root changed during publish");
  }
  return { configRoot, configRootStats, skillRoot, skillRootStats };
}

async function assertManagedRootsCurrent(snapshot: ManagedRootSnapshot, destination: string): Promise<void> {
  try {
    await assertManagedPath(snapshot.configRoot, destination);
    const configRootStats = await lstat(snapshot.configRoot);
    const skillRootStats = await lstat(snapshot.skillRoot);
    if (configRootStats.isSymbolicLink() || !configRootStats.isDirectory() || skillRootStats.isSymbolicLink() || !skillRootStats.isDirectory()
      || !sameObject(snapshot.configRootStats, configRootStats) || !sameObject(snapshot.skillRootStats, skillRootStats)) {
      throw new Error("Managed root changed during publish");
    }
  } catch (error) {
    if (error instanceof Error && error.message === "Managed root changed during publish") throw error;
    throw new Error("Managed root changed during publish", { cause: error });
  }
}

function recoveryArtifact(home: string, host: HostId, configRoot: string, skillRoot: string, logical: string, expectedHash: string, operation: "replace" | "remove"): RecoveryArtifact {
  const base = hostRecoveryDirectory(home, configRoot);
  return { host, configRoot, skillRoot, logicalPath: logical, originalSha256: expectedHash, operation, path: join(base, `${logical.split("/").join("--")}.${randomUUID()}.recovery`) };
}

async function captureOwned(change: ReceiptChange, artifact: RecoveryArtifact, roots: ManagedRootSnapshot): Promise<"captured" | "changed"> {
  await ensureManagedDirectory(change.configRoot, dirname(artifact.path));
  await assertManagedPath(change.configRoot, change.destination);
  await assertManagedPath(change.configRoot, artifact.path);
  await change.dependencies?.beforeOwnedFileCapture?.({ host: change.host, logicalPath: change.logicalPath, path: change.destination, recoveryPath: artifact.path });
  await assertManagedRootsCurrent(roots, change.destination);
  await assertManagedPath(change.configRoot, artifact.path);
  await rename(change.destination, artifact.path);
  const captured = await fileState(artifact.path);
  if (captured.state !== "regular" || sha256(captured.content) !== change.expectedHash) {
    try { await link(artifact.path, change.destination); } catch (error) { if (!isCode(error, "EEXIST")) throw error; }
    return "changed";
  }
  await change.dependencies?.afterOwnedFileCapture?.({ host: change.host, logicalPath: change.logicalPath, path: change.destination, recoveryPath: artifact.path });
  return "captured";
}

async function publishNoClobber(path: string, content: Buffer): Promise<boolean> {
  const temporary = join(dirname(path), `.three-aimigos-${randomUUID()}.tmp`);
  await writeFile(temporary, content, { mode: 0o600, flag: "wx" });
  try {
    try { await link(temporary, path); return true; }
    catch (error) { if (isCode(error, "EEXIST")) return false; throw error; }
  } finally { await rm(temporary, { force: true }); }
}

export async function applyReceiptChange(change: ReceiptChange): Promise<AppliedChange | "retained"> {
  const recovery = change.recovery;
  if (change.expectedHash === undefined && change.replacement !== undefined) await prepareDestination(change.configRoot, change.skillRoot, change.destination);
  const roots = await managedRootSnapshot(change.configRoot, change.skillRoot, change.destination);
  const rollbackRecovery = change.replacement !== undefined && change.replacementHash !== undefined
    ? recoveryArtifact(change.home, change.host, change.configRoot, change.skillRoot, change.logicalPath, change.replacementHash, "replace")
    : undefined;
  const journal: HostIntegrationJournal = {
    schemaVersion: 1,
    previous: change.previous,
    next: change.next,
    destination: { configRoot: change.configRoot, path: change.destination, beforeSha256: change.expectedHash ?? null, afterSha256: change.replacementHash ?? null, recovery, rollbackRecovery }
  };
  await writeJournal(change.home, journal);
  if (change.expectedHash !== undefined) {
    if (recovery === undefined) throw new Error("Installation transaction is invalid");
    const captured = await captureOwned(change, recovery, roots);
    if (captured === "changed") {
      await writeInstallReceipt(change.home, addRecovery(change.previous, recovery));
      await clearHostIntegrationJournal(change.home);
      return "retained";
    }
  }
  let replacementSnapshot: { content: Buffer; stats: Stats } | undefined;
  if (change.replacement !== undefined) {
    await change.dependencies?.beforeDestinationPublish?.({ host: change.host, logicalPath: change.logicalPath, path: change.destination });
    await assertManagedRootsCurrent(roots, change.destination);
    if (!(await publishNoClobber(change.destination, change.replacement))) {
      if (recovery !== undefined) {
        try { await link(recovery.path, change.destination); } catch (error) { if (!isCode(error, "EEXIST")) throw error; }
      }
      await writeInstallReceipt(change.home, addRecovery(change.previous, recovery));
      await clearHostIntegrationJournal(change.home);
      return "retained";
    }
    await assertManagedRootsCurrent(roots, change.destination);
    const published = await fileState(change.destination);
    if (published.state !== "regular" || change.replacementHash === undefined || sha256(published.content) !== change.replacementHash) {
      throw new Error("Published destination changed before receipt publication");
    }
    replacementSnapshot = { content: published.content, stats: published.stats };
    await change.dependencies?.afterDestinationPublish?.({ host: change.host, logicalPath: change.logicalPath, path: change.destination });
  } else {
    await change.dependencies?.afterDestinationPublish?.({ host: change.host, logicalPath: change.logicalPath, path: change.destination });
  }
  return {
    recovery,
    rollback: async () => {
      await assertManagedRootsCurrent(roots, change.destination);
      if (change.replacement !== undefined) {
        if (rollbackRecovery === undefined) throw new Error("Installation transaction is invalid");
        await ensureManagedDirectory(change.configRoot, dirname(rollbackRecovery.path));
        await assertManagedRootsCurrent(roots, change.destination);
        await assertManagedPath(change.configRoot, rollbackRecovery.path);
        await rename(change.destination, rollbackRecovery.path);
        const captured = await fileState(rollbackRecovery.path);
        if (replacementSnapshot === undefined || captured.state !== "regular" || change.replacementHash === undefined
          || sha256(captured.content) !== change.replacementHash || !sameObject(replacementSnapshot.stats, captured.stats)) {
          await assertManagedRootsCurrent(roots, change.destination);
          try { await link(rollbackRecovery.path, change.destination); } catch (error) { if (!isCode(error, "EEXIST")) throw error; }
          throw new Error("Destination changed during rollback; journal retained for manual recovery");
        }
      }
      if (recovery !== undefined) {
        try { await link(recovery.path, change.destination); } catch (error) { if (!isCode(error, "EEXIST")) throw error; }
      }
    }
  };
}

function receiptWithFile(receipt: InstallReceipt, file: ReceiptFile): InstallReceipt {
  return createInstallReceipt(file.packageVersion, [...receipt.files.filter(item => receiptKey(item) !== receiptKey(file)), file], receipt.recovery);
}

function receiptWithoutFile(receipt: InstallReceipt, file: ReceiptFile): InstallReceipt {
  return createInstallReceipt(receipt.packageVersion, receipt.files.filter(item => receiptKey(item) !== receiptKey(file)), receipt.recovery);
}

function emptyReceipt(packageVersion: string): InstallReceipt { return createInstallReceipt(packageVersion, []); }

function boundEntries(receipt: InstallReceipt, host: HostId, configRoot: string, skillRoot: string): ReceiptFile[] {
  return receipt.files.filter(file => file.host === host && file.configRoot === configRoot && file.skillRoot === skillRoot);
}

async function planHost(home: string, host: HostId, environment: InstallEnvironment | undefined, source: SourceFile[], receipt: InstallReceipt): Promise<HostPlan> {
  const configRoot = hostConfigRoot(home, host, environment);
  const skillRoot = skillRootForConfigRoot(host, configRoot);
  const existing = new Map(boundEntries(receipt, host, configRoot, skillRoot).map(file => [file.logicalPath, file]));
  const sourceNames = new Set(source.map(file => file.logicalPath));
  const plan: HostPlan = { host, configRoot, skillRoot, files: [], removals: [], unowned: false, modified: false };
  for (const item of source) {
    const path = join(skillRoot, ...item.logicalPath.split("/"));
    await assertManagedPath(configRoot, path);
    const state = await fileState(path);
    const previous = existing.get(item.logicalPath);
    if (state.state === "missing") plan.files.push({ source: item, path, expectedHash: undefined });
    else if (state.state !== "regular") plan.modified = true;
    else if (previous === undefined) plan.unowned = true;
    else if (sha256(state.content) === item.sha256) { /* Already current. */ }
    else if (sha256(state.content) === previous.sha256) plan.files.push({ source: item, path, expectedHash: previous.sha256 });
    else plan.modified = true;
  }
  for (const entry of existing.values()) {
    if (sourceNames.has(entry.logicalPath)) continue;
    const path = boundInstalledSkillPath(entry);
    await assertManagedPath(configRoot, path);
    const state = await fileState(path);
    if (state.state === "missing") plan.removals.push({ entry, path });
    else if (state.state === "regular" && sha256(state.content) === entry.sha256) plan.removals.push({ entry, path });
    else plan.modified = true;
  }
  return plan;
}

async function installUnlocked(options: InstallRequest, source: SourceFile[], dependencies: InstallDependencies): Promise<InstallResult> {
  const home = absolutePath(options.home ?? homedir(), "home directory");
  const hosts = normalizeHosts(options.hosts);
  let receipt = (await readInstallReceipt(home)) ?? emptyReceipt(options.packageVersion);
  const result: InstallResult = { installed: [], updated: [], refusedUnowned: [], retainedModified: [], wouldInstall: [], recoveryArtifacts: [] };
  for (const host of hosts) {
    const plan = await planHost(home, host, options.environment, source, receipt);
    if (plan.unowned) { addHost(result.refusedUnowned, host); continue; }
    if (plan.modified) { addHost(result.retainedModified, host); continue; }
    if (plan.files.length === 0 && plan.removals.length === 0) continue;
    if (options.dryRun === true) { addHost(result.wouldInstall, host); continue; }
    let changed = false;
    let installed = false;
    for (const file of plan.files) {
      const previous = boundEntries(receipt, host, plan.configRoot, plan.skillRoot).find(entry => entry.logicalPath === file.source.logicalPath);
      const artifact = file.expectedHash === undefined ? undefined : recoveryArtifact(home, host, plan.configRoot, plan.skillRoot, file.source.logicalPath, file.expectedHash, "replace");
      const nextFile: ReceiptFile = { host, configRoot: plan.configRoot, skillRoot: plan.skillRoot, logicalPath: file.source.logicalPath, packageVersion: options.packageVersion, sha256: file.source.sha256 };
      const next = addRecovery(receiptWithFile(receipt, nextFile), artifact);
      const applied = await applyReceiptChange({ home, previous: receipt, next, host, configRoot: plan.configRoot, skillRoot: plan.skillRoot, logicalPath: file.source.logicalPath, destination: file.path, expectedHash: file.expectedHash, replacement: file.source.content, replacementHash: file.source.sha256, recovery: artifact, dependencies });
      if (applied === "retained") { if (artifact !== undefined) addPath(result.recoveryArtifacts, artifact.path); addHost(result.retainedModified, host); break; }
      try { await writeInstallReceipt(home, next, dependencies); await clearHostIntegrationJournal(home); }
      catch (error) { await applied.rollback(); throw error; }
      receipt = next; changed = true; installed ||= previous === undefined;
      if (applied.recovery !== undefined) addPath(result.recoveryArtifacts, applied.recovery.path);
    }
    if (result.retainedModified.includes(host)) continue;
    for (const removal of plan.removals) {
      const state = await fileState(removal.path);
      if (state.state === "missing") { receipt = receiptWithoutFile(receipt, removal.entry); await writeInstallReceipt(home, receipt, dependencies); continue; }
      const artifact = recoveryArtifact(home, host, plan.configRoot, plan.skillRoot, removal.entry.logicalPath, removal.entry.sha256, "remove");
      const next = addRecovery(receiptWithoutFile(receipt, removal.entry), artifact);
      const applied = await applyReceiptChange({ home, previous: receipt, next, host, configRoot: plan.configRoot, skillRoot: plan.skillRoot, logicalPath: removal.entry.logicalPath, destination: removal.path, expectedHash: removal.entry.sha256, replacement: undefined, replacementHash: undefined, recovery: artifact, dependencies });
      if (applied === "retained") { addPath(result.recoveryArtifacts, artifact.path); addHost(result.retainedModified, host); break; }
      try { await writeInstallReceipt(home, next, dependencies); await clearHostIntegrationJournal(home); }
      catch (error) { await applied.rollback(); throw error; }
      receipt = next; changed = true; addPath(result.recoveryArtifacts, artifact.path);
    }
    if (!result.retainedModified.includes(host) && changed) addHost(installed ? result.installed : result.updated, host);
  }
  return result;
}

export async function runInstall(options: InstallRequest, dependencies: InstallDependencies = {}): Promise<InstallResult> {
  const home = absolutePath(options.home ?? homedir(), "home directory");
  const source = await sourceSnapshot(sourceDirectory(options), dependencies);
  const request = { ...options, home, environment: options.environment ?? process.env };
  if (request.dryRun === true) return installUnlocked(request, source, dependencies);
  return withHostIntegrationLock(home, async () => {
    await recoverPendingHostIntegrationJournal(home);
    return installUnlocked(request, source, dependencies);
  });
}
