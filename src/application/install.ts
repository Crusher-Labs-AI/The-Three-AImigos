import { createHash, randomUUID } from "node:crypto";
import { link, lstat, mkdir, readFile, readdir, rename, rm, writeFile } from "node:fs/promises";
import type { Stats } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { isProxy } from "node:util/types";
import { lock as lockFile } from "proper-lockfile";

export const hostIds = ["codex", "claude", "gemini"] as const;
export type HostId = (typeof hostIds)[number];

const receiptDirectory = ".three-aimigos";
const receiptFileName = "host-integration-receipt.json";
const lockFileName = "host-integration-lock";

interface ReceiptFile {
  host: HostId;
  logicalPath: string;
  packageVersion: string;
  sha256: string;
}

export interface InstallReceipt {
  schemaVersion: 2;
  packageVersion: string;
  files: ReceiptFile[];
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
  beforeOwnedFileCapture?: (file: { host: HostId; logicalPath: string; path: string }) => Promise<void>;
  beforeDestinationPublish?: (file: { host: HostId; logicalPath: string; path: string }) => Promise<void>;
  beforeReceiptPublish?: () => Promise<void>;
}

export interface InstallResult {
  installed: HostId[];
  updated: HostId[];
  refusedUnowned: HostId[];
  retainedModified: HostId[];
  wouldInstall: HostId[];
}

interface SourceFile {
  logicalPath: string;
  content: Buffer;
  sha256: string;
}

interface PlannedFile {
  source: SourceFile;
  path: string;
  expectedHash: string | undefined;
}

interface HostPlan {
  host: HostId;
  configRoot: string;
  skillRoot: string;
  files: PlannedFile[];
}

interface AppliedFile {
  kind: "installed" | "updated";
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

function assertInside(base: string, candidate: string): void {
  const candidateRelative = relative(base, candidate);
  if (candidateRelative === "" || candidateRelative === ".." || candidateRelative.startsWith(`..${sep}`) || isAbsolute(candidateRelative)) {
    throw new Error("Unsafe managed path");
  }
}

function sameIdentity(left: Stats, right: Stats): boolean {
  return left.dev === right.dev && left.ino === right.ino && left.size === right.size
    && left.birthtimeMs === right.birthtimeMs && left.mtimeMs === right.mtimeMs && left.ctimeMs === right.ctimeMs;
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

function sha256(value: Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

function normalizeLogicalPath(value: unknown): string {
  if (typeof value !== "string" || value.length === 0 || value.includes("\0") || value.includes("\\") || isAbsolute(value)) {
    throw new Error("Invalid logical skill path");
  }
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

export function hostSkillDirectory(home: string, host: HostId, environment?: InstallEnvironment): string {
  const root = hostConfigRoot(home, host, environment);
  return host === "gemini"
    ? join(root, ".gemini", "skills", "the-three-aimigos")
    : join(root, "skills", "the-three-aimigos");
}

export function installedSkillPath(home: string, host: HostId, path: string = "SKILL.md", environment?: InstallEnvironment): string {
  const skillRoot = hostSkillDirectory(home, host, environment);
  const logical = normalizeLogicalPath(path);
  return join(skillRoot, ...logical.split("/"));
}

export function installReceiptPath(home: string): string {
  return join(absolutePath(home, "home directory"), receiptDirectory, receiptFileName);
}

export function canonicalSkillDirectory(packageRoot: string): string {
  return join(absolutePath(packageRoot, "package root"), "skills", "the-three-aimigos");
}

export function canonicalSkillPath(packageRoot: string): string {
  return join(canonicalSkillDirectory(packageRoot), "SKILL.md");
}

export async function assertManagedPath(root: string, path: string): Promise<void> {
  const normalizedRoot = absolutePath(root, "managed root");
  const normalizedPath = absolutePath(path, "managed path");
  assertInside(normalizedRoot, normalizedPath);
  let rootStats: Stats;
  try { rootStats = await lstat(normalizedRoot); }
  catch (error) {
    if (isCode(error, "ENOENT")) return;
    throw error;
  }
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) throw new Error("Refusing symbolic-link managed root");
  let current = normalizedRoot;
  const components = relative(normalizedRoot, normalizedPath).split(sep);
  for (let index = 0; index < components.length; index += 1) {
    const component = components[index];
    if (component === undefined) throw new Error("Unsafe managed path");
    current = join(current, component);
    try {
      const metadata = await lstat(current);
      if (metadata.isSymbolicLink()) throw new Error("Refusing symbolic-link managed path");
      if (index < components.length - 1 && !metadata.isDirectory()) throw new Error("Managed path parent is not a directory");
    } catch (error) {
      if (isCode(error, "ENOENT")) return;
      throw error;
    }
  }
}

async function ensureRootDirectory(root: string): Promise<void> {
  const normalizedRoot = absolutePath(root, "managed root");
  try {
    const metadata = await lstat(normalizedRoot);
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) throw new Error("Refusing symbolic-link managed root");
  } catch (error) {
    if (!isCode(error, "ENOENT")) throw error;
    await mkdir(normalizedRoot, { recursive: true, mode: 0o700 });
    const metadata = await lstat(normalizedRoot);
    if (metadata.isSymbolicLink() || !metadata.isDirectory()) throw new Error("Refusing symbolic-link managed root", { cause: error });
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
      const metadata = await lstat(current);
      if (metadata.isSymbolicLink() || !metadata.isDirectory()) throw new Error("Refusing symbolic-link managed path");
    } catch (error) {
      if (!isCode(error, "ENOENT")) throw error;
      await mkdir(current, { mode: 0o700 });
      const metadata = await lstat(current);
      if (metadata.isSymbolicLink() || !metadata.isDirectory()) throw new Error("Refusing symbolic-link managed path", { cause: error });
    }
  }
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

async function sourceSnapshot(root: string): Promise<SourceFile[]> {
  const sourceRoot = absolutePath(root, "source skill directory");
  let rootStats: Stats;
  try { rootStats = await lstat(sourceRoot); }
  catch (error) { throw isCode(error, "ENOENT") ? new Error("Canonical skill is unavailable") : error; }
  if (rootStats.isSymbolicLink() || !rootStats.isDirectory()) throw new Error("Canonical skill contains an unsafe path");
  const files: SourceFile[] = [];
  const visit = async (directory: string): Promise<void> => {
    const entries = await readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const path = join(directory, entry.name);
      assertInside(sourceRoot, path);
      const metadata = await lstat(path);
      if (metadata.isSymbolicLink()) throw new Error("Canonical skill contains an unsafe path");
      if (metadata.isDirectory()) {
        await visit(path);
      } else if (metadata.isFile()) {
        const state = await fileState(path);
        if (state.state !== "regular") throw new Error("Canonical skill contains an unsafe path");
        files.push({ logicalPath: logicalPath(sourceRoot, path), content: state.content, sha256: sha256(state.content) });
      } else {
        throw new Error("Canonical skill contains an unsafe path");
      }
    }
  };
  await visit(sourceRoot);
  if (!files.some(file => file.logicalPath === "SKILL.md")) throw new Error("Canonical skill is unavailable");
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

function receiptKey(host: HostId, logical: string): string {
  return `${host}\0${logical}`;
}

function legacyPath(host: HostId): string {
  return host === "gemini"
    ? join(".gemini", "skills", "the-three-aimigos", "SKILL.md")
    : join(`.${host}`, "skills", "the-three-aimigos", "SKILL.md");
}

function parseReceiptFiles(value: unknown): ReceiptFile[] {
  if (!Array.isArray(value)) throw new Error("Installation receipt is invalid");
  const files: ReceiptFile[] = [];
  const seen = new Set<string>();
  for (const valueFile of value) {
    if (valueFile === null || typeof valueFile !== "object" || Array.isArray(valueFile)) throw new Error("Installation receipt is invalid");
    const file = valueFile as Record<string, unknown>;
    const host = file.host;
    const logical = file.logicalPath;
    const version = file.packageVersion;
    const hash = file.sha256;
    if (!validHost(host) || typeof logical !== "string" || typeof version !== "string" || version.length === 0
      || typeof hash !== "string" || !/^[a-f0-9]{64}$/.test(hash)) throw new Error("Installation receipt is invalid");
    const logicalPath = normalizeLogicalPath(logical);
    const key = receiptKey(host, logicalPath);
    if (seen.has(key)) throw new Error("Installation receipt is invalid");
    seen.add(key);
    files.push({ host, logicalPath, packageVersion: version, sha256: hash });
  }
  return files;
}

function validateReceipt(value: unknown): InstallReceipt {
  if (value === null || typeof value !== "object" || Array.isArray(value)) throw new Error("Installation receipt is invalid");
  const receipt = value as Record<string, unknown>;
  const version = receipt.packageVersion;
  if (typeof version !== "string" || version.length === 0) throw new Error("Installation receipt is invalid");
  if (receipt.schemaVersion === 2) return { schemaVersion: 2, packageVersion: version, files: parseReceiptFiles(receipt.files) };
  if (receipt.schemaVersion !== 1 || !Array.isArray(receipt.files)) throw new Error("Installation receipt is invalid");
  const migrated = receipt.files.map(valueFile => {
    if (valueFile === null || typeof valueFile !== "object" || Array.isArray(valueFile)) throw new Error("Installation receipt is invalid");
    const file = valueFile as Record<string, unknown>;
    if (!validHost(file.host) || file.path !== legacyPath(file.host) || typeof file.packageVersion !== "string" || file.packageVersion.length === 0
      || typeof file.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(file.sha256)) throw new Error("Installation receipt is invalid");
    return { host: file.host, logicalPath: "SKILL.md", packageVersion: file.packageVersion, sha256: file.sha256 };
  });
  return { schemaVersion: 2, packageVersion: version, files: parseReceiptFiles(migrated) };
}

export async function readInstallReceipt(home: string): Promise<InstallReceipt | undefined> {
  const path = installReceiptPath(home);
  await assertManagedPath(home, path);
  const state = await fileState(path);
  if (state.state === "missing") return undefined;
  if (state.state !== "regular") throw new Error("Installation receipt is invalid");
  try { return validateReceipt(JSON.parse(state.content.toString("utf8")) as unknown); }
  catch (error) { throw error instanceof Error && error.message === "Installation receipt is invalid" ? error : new Error("Installation receipt is invalid"); }
}

function createReceipt(packageVersion: string, files: Iterable<ReceiptFile>): InstallReceipt {
  return {
    schemaVersion: 2,
    packageVersion,
    files: [...files].sort((left, right) => {
      const hostOrder = hostIds.indexOf(left.host) - hostIds.indexOf(right.host);
      if (hostOrder !== 0) return hostOrder;
      if (left.logicalPath === "SKILL.md") return right.logicalPath === "SKILL.md" ? 0 : -1;
      if (right.logicalPath === "SKILL.md") return 1;
      return left.logicalPath.localeCompare(right.logicalPath);
    })
  };
}

async function writeTemporary(directory: string, value: Buffer): Promise<string> {
  const path = join(directory, `.three-aimigos-${randomUUID()}.tmp`);
  await writeFile(path, value, { mode: 0o600, flag: "wx" });
  return path;
}

export async function writeInstallReceipt(home: string, receipt: InstallReceipt, dependencies: Pick<InstallDependencies, "beforeReceiptPublish"> = {}): Promise<void> {
  const normalizedHome = absolutePath(home, "home directory");
  const normalizedReceipt = validateReceipt(receipt);
  const path = installReceiptPath(normalizedHome);
  const directory = dirname(path);
  await ensureManagedDirectory(normalizedHome, directory);
  await assertManagedPath(normalizedHome, path);
  const temporary = await writeTemporary(directory, Buffer.from(`${JSON.stringify(normalizedReceipt, null, 2)}\n`, "utf8"));
  try {
    await dependencies.beforeReceiptPublish?.();
    await assertManagedPath(normalizedHome, path);
    await rename(temporary, path);
  } finally {
    await rm(temporary, { force: true });
  }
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
      const concurrent = await fileState(anchor);
      if (concurrent.state !== "regular") throw new Error("Installation lock is invalid", { cause: error });
    }
  }
  else if (state.state !== "regular") throw new Error("Installation lock is invalid");
  const release = await lockFile(anchor, {
    realpath: false,
    stale: 30_000,
    update: 10_000,
    retries: { retries: 2, factor: 1, minTimeout: 25, maxTimeout: 25 }
  });
  try { return await action(); }
  finally {
    try { await release(); } catch { /* The next operation will recover a stale lock. */ }
  }
}

async function prepareDestination(configRoot: string, skillRoot: string, path: string): Promise<void> {
  await ensureRootDirectory(configRoot);
  await ensureManagedDirectory(configRoot, skillRoot);
  const directory = dirname(path);
  if (directory !== skillRoot) await ensureManagedDirectory(skillRoot, directory);
  await assertManagedPath(configRoot, path);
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

async function publishNoClobber(temporary: string, path: string): Promise<boolean> {
  try {
    await link(temporary, path);
    return true;
  } catch (error) {
    if (isCode(error, "EEXIST")) return false;
    throw error;
  }
}

async function applyFile(
  host: HostId,
  logical: string,
  configRoot: string,
  skillRoot: string,
  file: PlannedFile,
  dependencies: InstallDependencies
): Promise<AppliedFile | undefined> {
  await prepareDestination(configRoot, skillRoot, file.path);
  const details = { host, logicalPath: logical, path: file.path };
  const directory = dirname(file.path);
  if (file.expectedHash === undefined) {
    await dependencies.beforeDestinationPublish?.(details);
    await assertManagedPath(configRoot, file.path);
    const temporary = await writeTemporary(directory, file.source.content);
    try {
      if (!(await publishNoClobber(temporary, file.path))) return undefined;
    } finally {
      await rm(temporary, { force: true });
    }
    return {
      kind: "installed",
      async rollback(): Promise<void> {
        const state = await fileState(file.path);
        if (state.state !== "regular" || sha256(state.content) !== file.source.sha256) throw new Error("Installed file changed before rollback");
        await rm(file.path, { force: false });
      },
      finalize: () => Promise.resolve()
    };
  }

  await dependencies.beforeOwnedFileCapture?.(details);
  await assertManagedPath(configRoot, file.path);
  const backup = join(directory, `.${logical.replaceAll("/", "-")}.three-aimigos-${randomUUID()}.backup`);
  try { await rename(file.path, backup); }
  catch (error) {
    if (isCode(error, "ENOENT")) return undefined;
    throw error;
  }
  const captured = await fileState(backup);
  if (captured.state !== "regular" || sha256(captured.content) !== file.expectedHash) {
    if (!(await restoreCapturedFile(backup, file.path))) throw new Error("Managed file changed during installation; backup retained");
    return undefined;
  }
  const temporary = await writeTemporary(directory, file.source.content);
  try {
    await dependencies.beforeDestinationPublish?.(details);
    await assertManagedPath(configRoot, file.path);
    if (!(await publishNoClobber(temporary, file.path))) {
      if (!(await restoreCapturedFile(backup, file.path))) throw new Error("Managed file changed during installation; backup retained");
      return undefined;
    }
  } finally {
    await rm(temporary, { force: true });
  }
  return {
    kind: "updated",
    async rollback(): Promise<void> {
      const state = await fileState(file.path);
      if (state.state !== "regular" || sha256(state.content) !== file.source.sha256) throw new Error("Installed file changed before rollback");
      await rm(file.path, { force: false });
      if (!(await restoreCapturedFile(backup, file.path))) throw new Error("Unable to restore prior managed file");
    },
    async finalize(): Promise<void> { await rm(backup, { force: true }); }
  };
}

async function planHost(
  home: string,
  host: HostId,
  sourceFiles: readonly SourceFile[],
  receiptFiles: ReadonlyMap<string, ReceiptFile>,
  environment: InstallEnvironment | undefined
): Promise<{ state: "ready"; plan: HostPlan } | { state: "unowned" } | { state: "modified" }> {
  const configRoot = hostConfigRoot(home, host, environment);
  const skillRoot = hostSkillDirectory(home, host, environment);
  const files: PlannedFile[] = [];
  let unowned = false;
  let modified = false;
  for (const source of sourceFiles) {
    const path = installedSkillPath(home, host, source.logicalPath, environment);
    await assertManagedPath(configRoot, path);
    const state = await fileState(path);
    const receipt = receiptFiles.get(receiptKey(host, source.logicalPath));
    if (state.state === "missing") {
      files.push({ source, path, expectedHash: undefined });
    } else if (receipt === undefined) {
      unowned = true;
    } else if (state.state !== "regular" || sha256(state.content) !== receipt.sha256) {
      modified = true;
    } else {
      files.push({ source, path, expectedHash: receipt.sha256 });
    }
  }
  if (unowned) return { state: "unowned" };
  if (modified) return { state: "modified" };
  return { state: "ready", plan: { host, configRoot, skillRoot, files } };
}

function addHost(target: HostId[], host: HostId): void {
  if (!target.includes(host)) target.push(host);
}

async function install(
  options: InstallRequest,
  sourceFiles: readonly SourceFile[],
  home: string,
  hosts: readonly HostId[],
  dryRun: boolean,
  dependencies: InstallDependencies
): Promise<InstallResult> {
  const currentReceipt = await readInstallReceipt(home);
  let receiptFiles = new Map<string, ReceiptFile>(currentReceipt?.files.map(file => [receiptKey(file.host, file.logicalPath), file]) ?? []);
  const result: InstallResult = { installed: [], updated: [], refusedUnowned: [], retainedModified: [], wouldInstall: [] };
  for (const host of hosts) {
    const planned = await planHost(home, host, sourceFiles, receiptFiles, options.environment);
    if (planned.state === "unowned") {
      addHost(result.refusedUnowned, host);
      continue;
    }
    if (planned.state === "modified") {
      addHost(result.retainedModified, host);
      continue;
    }
    if (dryRun) {
      if (planned.plan.files.length > 0) addHost(result.wouldInstall, host);
      continue;
    }
    let installed = false;
    let updated = false;
    let retained = false;
    for (const file of planned.plan.files) {
      const applied = await applyFile(host, file.source.logicalPath, planned.plan.configRoot, planned.plan.skillRoot, file, dependencies);
      if (applied === undefined) {
        retained = true;
        break;
      }
      const nextFiles = new Map(receiptFiles);
      nextFiles.set(receiptKey(host, file.source.logicalPath), {
        host,
        logicalPath: file.source.logicalPath,
        packageVersion: options.packageVersion,
        sha256: file.source.sha256
      });
      try {
        await writeInstallReceipt(home, createReceipt(options.packageVersion, nextFiles.values()), dependencies);
      } catch (error) {
        await applied.rollback();
        throw error;
      }
      await applied.finalize();
      receiptFiles = nextFiles;
      installed ||= applied.kind === "installed";
      updated ||= applied.kind === "updated";
    }
    if (retained) addHost(result.retainedModified, host);
    else if (updated) addHost(result.updated, host);
    else if (installed) addHost(result.installed, host);
  }
  return result;
}

export async function runInstall(options: InstallRequest, dependencies: InstallDependencies = {}): Promise<InstallResult> {
  const home = absolutePath(options.home ?? homedir(), "home directory");
  const hosts = normalizeHosts(options.hosts);
  if (typeof options.packageVersion !== "string" || options.packageVersion.length === 0 || options.packageVersion.includes("\0")) throw new Error("Invalid package version");
  const dryRun = options.dryRun === true;
  const effectiveOptions: InstallRequest = { ...options, environment: options.environment ?? process.env };
  const files = await sourceSnapshot(sourceDirectory(effectiveOptions));
  const action = (): Promise<InstallResult> => install(effectiveOptions, files, home, hosts, dryRun, dependencies);
  return dryRun ? action() : withHostIntegrationLock(home, action);
}
