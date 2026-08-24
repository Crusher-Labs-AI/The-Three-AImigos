import { refreshCatalog } from "../catalog/catalog.js";
import { recommendModels } from "../catalog/recommend.js";
import type { CatalogModel, ModelCatalog } from "../catalog/types.js";
import { ProjectConfigSchema, type ProjectConfig, type RoleId } from "../config/schema.js";
import { createProjectConfig } from "../config/store.js";
import { configPath } from "../config/paths.js";
import { access } from "node:fs/promises";
import { modelChoiceValue, type WizardEnvironment, type WizardIO, type WizardModelChoice, type WizardProviderHealth } from "../ui/wizard.js";

export interface InitOptions {
  root: string;
  io: WizardIO;
  catalog?: ModelCatalog;
  probeAccess?: (model: CatalogModel) => Promise<boolean>;
  environment?: () => WizardEnvironment;
  inspectProviderHealth?: () => Promise<WizardProviderHealth>;
}

const roles = ["architect", "auditor", "visionary"] as const;
const explicitlyApproved = (value: unknown): boolean => value === true;
export const MODEL_VERIFICATION_FAILED_MESSAGE = "Model access could not be verified. No configuration was saved. Run three-aimigos init again and retry or choose another model.";
export const PROJECT_ALREADY_INITIALIZED_MESSAGE = "Project is already initialized. Run three-aimigos configure to change its configuration.";

export type VerificationCommand = "init" | "configure";

// `configure` edits an existing project, so an abandoned run leaves the previous configuration
// in place rather than writing nothing, and the command to repeat differs from `init`.
const verificationGuidance = (command: VerificationCommand): string =>
  (command === "configure" ? "No configuration change was saved." : "No configuration was saved.")
  + ` Run three-aimigos ${command} again and retry or choose another model.`;

export class ModelVerificationError extends Error {
  constructor(model?: Pick<CatalogModel, "provider" | "id" | "displayName">, command: VerificationCommand = "init") {
    super(model === undefined
      ? MODEL_VERIFICATION_FAILED_MESSAGE
      : `Model access could not be verified for ${model.displayName} (${model.provider}). ${verificationGuidance(command)}`);
    this.name = "ModelVerificationError";
  }
}

// A declined probe is a user decision, not a command failure, and must not surface as one.
export class ModelProbeDeclinedError extends Error {
  constructor(model: Pick<CatalogModel, "provider" | "id" | "displayName">, command: VerificationCommand = "init") {
    super(`Access verification for ${model.displayName} (${model.provider}) was declined. ${verificationGuidance(command)}`);
    this.name = "ModelProbeDeclinedError";
  }
}

export class ProjectAlreadyInitializedError extends Error {
  constructor() {
    super(PROJECT_ALREADY_INITIALIZED_MESSAGE);
    this.name = "ProjectAlreadyInitializedError";
  }
}

function choice(model: CatalogModel, recommended: boolean): WizardModelChoice {
  if (model.availability !== "verified" && model.availability !== "known") throw new Error("Model is not compatible");
  return { provider: model.provider, model: model.id, label: model.displayName, recommended, availability: model.availability };
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const nested of Object.values(value)) deepFreeze(nested);
  }
  return value;
}

async function selectRole(options: InitOptions, catalog: ModelCatalog, role: RoleId, architectProvider?: ProjectConfig["roles"]["architect"]["provider"]): Promise<{ assignment: ProjectConfig["roles"][RoleId]; model: CatalogModel }> {
  const ranked = recommendModels(role, catalog, architectProvider === undefined ? {} : { architectProvider });
  if (ranked.length === 0) throw new Error(`No compatible model for ${role}`);
  const all = ranked.map((entry, index) => choice(entry.model, index === 0));
  let selected = await options.io.selectModel({ role, choices: all.filter(item => item.recommended), showingAll: false });
  if (selected === "show-all") selected = await options.io.selectModel({ role, choices: all, showingAll: true });
  if (selected === null || selected === "show-all") throw new Error("Setup cancelled");
  const selectedChoice = all.find(item => modelChoiceValue(item) === selected);
  const model = selectedChoice === undefined ? undefined : catalog.get(selectedChoice.provider, selectedChoice.model);
  if (model === undefined) throw new Error("Selected model is not compatible");
  const availability = model.availability === "verified" ? "verified" : "known";
  return { assignment: { provider: model.provider, model: model.id, availability }, model };
}

export async function runInit(options: InitOptions): Promise<ProjectConfig> {
  let missing = false;
  try { await access(configPath(options.root)); }
  catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT") missing = true;
    else throw new Error("Configuration already exists", { cause: error });
  }
  if (!missing) throw new ProjectAlreadyInitializedError();
  await options.io.environmentDetected(options.environment?.() ?? { root: options.root, platform: process.platform, nodeVersion: process.version });
  await options.io.providerHealth(await (options.inspectProviderHealth?.() ?? Promise.resolve({ providers: [] })));
  const catalog = options.catalog ?? await refreshCatalog();
  const assignments = {} as ProjectConfig["roles"];
  const selectedModels = {} as Record<RoleId, CatalogModel>;
  for (const role of roles) {
    const selected = await selectRole(options, catalog, role, role === "architect" ? undefined : assignments.architect.provider);
    assignments[role] = selected.assignment;
    selectedModels[role] = selected.model;
  }
  const profile = await options.io.selectProfile();
  if (profile === null) throw new Error("Setup cancelled");
  ProjectConfigSchema.parse({ schemaVersion: 1, profile, roles: assignments, requireCrossProviderAuditor: true, maxAuditRounds: 2, retention: "summary", allowFullCouncil: true });
  const verifiedRoles = { ...assignments };
  for (const role of roles) {
    const model = selectedModels[role];
    if (model.availability === "known") {
      if (!explicitlyApproved(await options.io.confirmProbe(choice(model, false)))) throw new ModelProbeDeclinedError(model);
      if (options.probeAccess === undefined || !explicitlyApproved(await options.probeAccess(model))) throw new ModelVerificationError(model);
      verifiedRoles[role] = { ...verifiedRoles[role], availability: "verified" };
    }
  }
  const canonical = ProjectConfigSchema.parse({ schemaVersion: 1, profile, roles: verifiedRoles, requireCrossProviderAuditor: true, maxAuditRounds: 2, retention: "summary", allowFullCouncil: true });
  const confirmed = deepFreeze(ProjectConfigSchema.parse(canonical));
  await options.io.disclose(confirmed);
  if (!explicitlyApproved(await options.io.confirmSave(confirmed))) throw new Error("Setup cancelled");
  await createProjectConfig(options.root, canonical);
  return canonical;
}
