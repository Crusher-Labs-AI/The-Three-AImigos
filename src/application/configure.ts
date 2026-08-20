import { ProjectConfigSchema, type ProjectConfig } from "../config/schema.js";
import { loadProjectConfig, updateProjectConfigIfUnchanged } from "../config/store.js";
import type { WizardIO } from "../ui/wizard.js";
import { refreshCatalog } from "../catalog/catalog.js";
import type { CatalogModel, ModelCatalog } from "../catalog/types.js";
import { interpretProbeResult, ModelProbeDeclinedError, ModelVerificationError, type ModelProbeResult } from "./init.js";
const explicitlyApproved = (value: unknown): boolean => value === true;
export const PROJECT_NOT_INITIALIZED_MESSAGE = "Project is not initialized. Run three-aimigos init first.";

export class ProjectNotInitializedError extends Error {
  constructor() {
    super(PROJECT_NOT_INITIALIZED_MESSAGE);
    this.name = "ProjectNotInitializedError";
  }
}

export interface ConfigureOptions { root: string; io: Pick<WizardIO, "configure" | "confirmSave" | "confirmProbe">; catalog?: ModelCatalog; probeAccess?: (model: CatalogModel) => Promise<ModelProbeResult> }

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const nested of Object.values(value)) deepFreeze(nested);
  }
  return value;
}

function isMissingProjectConfig(error: unknown): boolean {
  try {
    return typeof error === "object" && error !== null && Reflect.get(error, "code") === "ENOENT";
  } catch {
    return false;
  }
}

export async function runConfigure(options: ConfigureOptions): Promise<ProjectConfig> {
  let current: ProjectConfig;
  try {
    current = await loadProjectConfig(options.root);
  } catch (error) {
    if (isMissingProjectConfig(error)) throw new ProjectNotInitializedError();
    throw error;
  }
  const catalog = options.catalog ?? await refreshCatalog();
  const changes = await options.io.configure(current, catalog);
  if (changes === null) throw new Error("Configuration cancelled");
  const changedRoles: Partial<ProjectConfig["roles"]> = {};
  const modelsToProbe: Array<{ role: keyof ProjectConfig["roles"]; model: CatalogModel }> = [];
  if (changes.roles !== undefined) {
    for (const role of ["architect", "auditor", "visionary"] as const) {
      const assignment = changes.roles[role];
      if (assignment === undefined) continue;
      const model = catalog.get(assignment.provider, assignment.model);
      if (model === undefined || (model.availability !== "verified" && model.availability !== "known")) throw new Error("Selected model is not compatible");
      if (model.availability === "verified" && assignment.availability !== "verified") throw new Error("Selected model is not compatible");
      changedRoles[role] = { provider: model.provider, model: model.id, availability: model.availability };
      if (model.availability === "known") modelsToProbe.push({ role, model });
    }
  }
  const candidate = ProjectConfigSchema.parse({
    ...current,
    ...changes,
    roles: { ...current.roles, ...changedRoles }
  });
  const verifiedRoles = { ...candidate.roles };
  for (const { role, model } of modelsToProbe) {
    const selected = { provider: model.provider, model: model.id, label: model.displayName, recommended: false, availability: "known" as const };
    // These are distinct outcomes and must not collapse into one untyped error: the CLI can only
    // render a useful message for a recognized error, so a declined probe and an unverifiable
    // model both surfaced as "command failed" with no indication of which model or why.
    if (!explicitlyApproved(await options.io.confirmProbe(selected))) throw new ModelProbeDeclinedError(model, "configure");
    if (options.probeAccess === undefined) throw new ModelVerificationError(model, "configure");
    const outcome = interpretProbeResult(await options.probeAccess(model));
    if (!outcome.verified) throw new ModelVerificationError(model, "configure", outcome.reason);
    verifiedRoles[role] = { ...verifiedRoles[role], availability: "verified" };
  }
  const canonical = ProjectConfigSchema.parse({ ...candidate, roles: verifiedRoles });
  const confirmed = deepFreeze(ProjectConfigSchema.parse(canonical));
  if (!explicitlyApproved(await options.io.confirmSave(confirmed))) throw new Error("Configuration cancelled");
  await updateProjectConfigIfUnchanged(options.root, current, canonical);
  return canonical;
}
