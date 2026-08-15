import { constants, type Dirent, type Stats } from "node:fs";
import { lstat, open, opendir, realpath } from "node:fs/promises";
import { isAbsolute, relative, resolve } from "node:path";

export interface DashboardFileHandle {
  stat(): Promise<Stats>;
  readBuffer(): Promise<Buffer>;
  readUtf8(): Promise<string>;
  close(): Promise<void>;
}

export interface DashboardDirectory extends AsyncIterable<Dirent> {
  close(): Promise<void>;
}

export interface DashboardFileSystem {
  lstat(path: string): Promise<Stats>;
  realpath(path: string): Promise<string>;
  openFile(path: string, flags: number): Promise<DashboardFileHandle>;
  openDirectory(path: string): Promise<DashboardDirectory>;
}

export interface ContainedFileMetadata {
  path: string;
  name: string;
  size: number;
  mtimeMs: number;
}

const defaultFileSystem: DashboardFileSystem = {
  lstat,
  realpath,
  openDirectory: path => opendir(path),
  async openFile(path, flags) {
    const handle = await open(path, flags);
    return {
      stat: () => handle.stat(),
      readBuffer: () => handle.readFile(),
      readUtf8: () => handle.readFile({ encoding: "utf8" }),
      close: () => handle.close()
    };
  }
};

function contained(root: string, target: string): boolean {
  const pathFromRoot = relative(root, target);
  return pathFromRoot === "" || (!isAbsolute(pathFromRoot) && pathFromRoot !== ".." && !pathFromRoot.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`));
}

function samePath(left: string, right: string): boolean {
  return relative(resolve(left), resolve(right)) === "";
}

function sameFile(left: Stats, right: Stats): boolean {
  return left.dev === right.dev
    && left.ino === right.ino
    && left.birthtimeMs === right.birthtimeMs;
}

function accessError(reason: string): Error {
  return new Error(`Dashboard file access rejected: ${reason}`);
}

function readFlags(): number {
  const noFollow = process.platform === "win32" ? 0 : constants.O_NOFOLLOW;
  return constants.O_RDONLY | noFollow;
}

export function createContainedFileAccess(root: string, fileSystem: DashboardFileSystem = defaultFileSystem) {
  const lexicalRoot = resolve(root);
  let canonicalRootPromise: Promise<string> | undefined;

  async function validateRoot(): Promise<string> {
    const before = await fileSystem.lstat(lexicalRoot);
    if (before.isSymbolicLink()) throw accessError("linked or reparse-point roots are not allowed");
    if (!before.isDirectory()) throw accessError("root is not a directory");
    const resolvedRoot = await fileSystem.realpath(lexicalRoot);
    if (!samePath(lexicalRoot, resolvedRoot)) throw accessError("root resolves through a link or reparse point");
    const after = await fileSystem.lstat(lexicalRoot);
    if (after.isSymbolicLink() || !after.isDirectory() || !sameFile(before, after)) {
      throw accessError("root changed while it was validated");
    }
    return resolvedRoot;
  }

  function canonicalRoot(): Promise<string> {
    canonicalRootPromise ??= validateRoot();
    return canonicalRootPromise;
  }

  function lexicalCandidate(path: string): string {
    const candidate = resolve(path);
    if (!contained(lexicalRoot, candidate)) throw accessError("path is outside the configured root");
    return candidate;
  }

  async function canonicalCandidate(path: string): Promise<string> {
    const resolvedRoot = await canonicalRoot();
    const resolvedTarget = await fileSystem.realpath(path);
    if (!contained(resolvedRoot, resolvedTarget)) throw accessError("target is outside the configured root");
    return resolvedTarget;
  }

  async function prepareRegularFile(path: string): Promise<{
    path: string;
    canonicalPath: string;
    identity: Stats;
  }> {
    const candidate = lexicalCandidate(path);
    const identity = await fileSystem.lstat(candidate);
    if (identity.isSymbolicLink()) throw accessError("linked files are not allowed");
    if (!identity.isFile()) throw accessError("target is not a regular file");
    const canonicalPath = await canonicalCandidate(candidate);
    return { path: candidate, canonicalPath, identity };
  }

  async function readFile<T>(
    path: string,
    maximumBytes: number,
    read: (handle: DashboardFileHandle) => Promise<T>,
    byteLength: (value: T) => number
  ): Promise<T> {
    const prepared = await prepareRegularFile(path);
    const handle = await fileSystem.openFile(prepared.path, readFlags());
    try {
      const opened = await handle.stat();
      if (!opened.isFile() || !sameFile(prepared.identity, opened)) {
        throw accessError("file identity changed before it could be read");
      }
      if (opened.size > maximumBytes) throw new Error("Dashboard data file exceeds the size limit");
      if (await canonicalCandidate(prepared.path) !== prepared.canonicalPath) {
        throw accessError("file target changed before it could be read");
      }
      const contents = await read(handle);
      if (byteLength(contents) > maximumBytes) throw new Error("Dashboard data file exceeds the size limit");
      return contents;
    } finally {
      await handle.close();
    }
  }

  return {
    async ready(): Promise<void> {
      await canonicalRoot();
    },
    readBuffer(path: string, maximumBytes: number): Promise<Buffer> {
      return readFile(path, maximumBytes, handle => handle.readBuffer(), contents => contents.byteLength);
    },
    readUtf8(path: string, maximumBytes: number): Promise<string> {
      return readFile(path, maximumBytes, handle => handle.readUtf8(), contents => Buffer.byteLength(contents, "utf8"));
    },
    async inspectFile(path: string, maximumBytes: number): Promise<ContainedFileMetadata> {
      const prepared = await prepareRegularFile(path);
      if (prepared.identity.size > maximumBytes) throw new Error("Dashboard data file exceeds the size limit");
      return {
        path: prepared.path,
        name: prepared.path.slice(Math.max(prepared.path.lastIndexOf("/"), prepared.path.lastIndexOf("\\")) + 1),
        size: prepared.identity.size,
        mtimeMs: prepared.identity.mtimeMs
      };
    },
    async openDirectory(path: string): Promise<DashboardDirectory> {
      const candidate = lexicalCandidate(path);
      const before = await fileSystem.lstat(candidate);
      if (before.isSymbolicLink()) throw accessError("linked directories are not allowed");
      if (!before.isDirectory()) throw accessError("target is not a directory");
      const resolvedBefore = await canonicalCandidate(candidate);
      const directory = await fileSystem.openDirectory(candidate);
      try {
        const after = await fileSystem.lstat(candidate);
        const resolvedAfter = await canonicalCandidate(candidate);
        if (!sameFile(before, after) || resolvedBefore !== resolvedAfter) {
          throw accessError("directory target changed before it could be opened");
        }
        return directory;
      } catch (error) {
        await directory.close().catch(() => undefined);
        throw error;
      }
    }
  };
}
