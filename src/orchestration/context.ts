import { isAbsolute, relative, resolve, sep } from "node:path";

import { RoleIdSchema, type RoleId } from "../config/schema.js";
import {
  ContextManifestSchema,
  RoleContextSchema,
  type ContextManifest,
  type RoleContext
} from "./contracts.js";

export class ContextScopeError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ContextScopeError";
  }
}

interface PathScopeOptions {
  projectRoot: string;
  permittedPaths: readonly string[];
  wholeRepository: boolean;
}

interface BuildRoleContextOptions extends PathScopeOptions {
  role: RoleId;
  manifest: ContextManifest;
}

interface NormalizeResponseFilesOptions extends PathScopeOptions {
  files: readonly string[];
}

interface ResolvedProjectPath {
  absolute: string;
  relative: string;
}

function hasTraversal(path: string): boolean {
  return path.split(/[\\/]+/u).includes("..");
}

function normalizeRelative(path: string): string {
  return path === "" ? "." : path.split(/[\\/]+/u).join("/");
}

function resolveProjectPath(projectRoot: string, candidate: string): ResolvedProjectPath {
  if (candidate.length === 0 || candidate.includes("\0") || hasTraversal(candidate)) {
    throw new ContextScopeError("Path is outside project scope");
  }
  const root = resolve(projectRoot);
  const absolute = resolve(root, candidate);
  const relativePath = relative(root, absolute);
  if (
    isAbsolute(relativePath)
    || relativePath === ".."
    || relativePath.startsWith(`..${sep}`)
  ) {
    throw new ContextScopeError("Path is outside project scope");
  }
  return { absolute, relative: normalizeRelative(relativePath) };
}

function isWithin(allowed: string, candidate: string): boolean {
  const relativePath = relative(allowed, candidate);
  return relativePath === ""
    || (!isAbsolute(relativePath) && relativePath !== ".." && !relativePath.startsWith(`..${sep}`));
}

export function resolvePermittedPaths(options: PathScopeOptions): string[] {
  const resolved = options.permittedPaths.map(path => resolveProjectPath(options.projectRoot, path));
  if (!options.wholeRepository && resolved.some(path => path.relative === ".")) {
    throw new ContextScopeError("Whole-repository context requires an explicit request flag");
  }
  return [...new Set(resolved.map(path => path.absolute))];
}

function resolveManifest(
  options: PathScopeOptions,
  manifest: ContextManifest
): Array<{ kind: ContextManifest["entries"][number]["kind"]; path: string; absolute: string; roles: RoleId[] }> {
  const permitted = resolvePermittedPaths(options);
  const parsed = ContextManifestSchema.parse(manifest);
  return parsed.entries.map(entry => {
    const scoped = resolveProjectPath(options.projectRoot, entry.path);
    if (!options.wholeRepository && scoped.relative === ".") {
      throw new ContextScopeError("Whole-repository context requires an explicit request flag");
    }
    if (!permitted.some(allowed => isWithin(allowed, scoped.absolute))) {
      throw new ContextScopeError("Context entry is outside permitted paths");
    }
    return { kind: entry.kind, path: scoped.relative, absolute: scoped.absolute, roles: entry.roles };
  });
}

export function buildRoleContext(options: BuildRoleContextOptions): RoleContext {
  const role = RoleIdSchema.parse(options.role);
  const parsedManifest = ContextManifestSchema.parse(options.manifest);
  const entries = resolveManifest(options, parsedManifest)
    .filter(entry => entry.roles.includes(role))
    .map(({ kind, path }) => ({ kind, path }));
  return RoleContextSchema.parse({
    wholeRepository: options.wholeRepository,
    entries,
    priorDecisions: parsedManifest.priorDecisions
      .filter(decision => decision.roles.includes(role))
      .map(decision => decision.summary)
  });
}

export function normalizeResponseFiles(options: NormalizeResponseFilesOptions): string[] {
  const permitted = resolvePermittedPaths(options);
  const normalized = options.files.map(file => {
    const scoped = resolveProjectPath(options.projectRoot, file);
    if (!permitted.some(allowed => isWithin(allowed, scoped.absolute))) {
      throw new ContextScopeError("Response file is outside permitted paths");
    }
    return scoped.relative;
  });
  return [...new Set(normalized)];
}
