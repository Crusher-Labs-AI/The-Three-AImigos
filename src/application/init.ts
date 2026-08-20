import { isProxy } from "node:util/types";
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
  probeAccess?: (model: CatalogModel) => Promise<ModelProbeResult>;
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

// A verification failure has one of a few local causes the adapter already distinguished:
// CLI missing from PATH, CLI not signed in, model not exposed to the account, an unsupported
// command surface, or a probe that did not complete. Discarding that distinction reduces every
// failure to one generic sentence and turns a ten-second local fix into a debugging session.
export const modelProbeFailureReasons = ["install-provider", "authenticate", "choose-model", "continue-without-role", "retry"] as const;
export type ModelProbeFailureReason = (typeof modelProbeFailureReasons)[number];
export type ModelProbeResult = boolean | { verified: boolean; reason?: ModelProbeFailureReason };

const providerCliNames: Readonly<Record<string, string>> = {
  anthropic: "Claude Code (claude)",
  openai: "Codex (codex)",
  "google-gemini": "Gemini CLI (gemini)",
  "google-antigravity": "Google Antigravity",
  xai: "Grok Build (grok)"
};

// Each sentence must stay true for every provider and every code path that can emit its
// reason: "authenticate" can also mean sign-in state could not be confirmed (the Gemini CLI
// has no status command), "install-provider" can also mean an installed CLI that failed its
// version check, "choose-model" can fire before any sign-in was established, and "retry"
// covers probes that completed with an unexpected response as well as ones that did not finish.
function describeProbeFailure(provider: string, reason: ModelProbeFailureReason): string {
  const cli = Object.prototype.hasOwnProperty.call(providerCliNames, provider) ? providerCliNames[provider] as string : "provider";
  switch (reason) {
    case "install-provider": return `the ${cli} CLI was not found on this terminal's PATH or did not respond (install it, or open a new terminal so PATH changes apply)`;
    case "authenticate": return `the ${cli} CLI is installed but its sign-in could not be confirmed (run its login once, then retry)`;
    case "choose-model": return `this model is not available through the ${cli} CLI`;
    case "continue-without-role": return `the installed ${cli} CLI does not support the required non-interactive command surface`;
    case "retry": return `the model probe did not return the expected verification response`;
  }
}

// Only a literal `true`, or an object whose own `verified` data property is literally `true`,
// verifies. Prototype-chain values and accessors do not count: an `Object.create({ verified:
// true })` or a getter must fail closed, matching how the CLI layer validates provider results.
// Anything else fails closed, and a recognized reason is preserved for the error message.
export function interpretProbeResult(value: unknown): { verified: true } | { verified: false; reason?: ModelProbeFailureReason } {
  try {
    if (value === true) return { verified: true };
    if (value !== null && typeof value === "object" && !Array.isArray(value) && !isProxy(value)) {
      const ownData = (key: string): unknown => {
        const descriptor = Object.getOwnPropertyDescriptor(value, key);
        return descriptor !== undefined && "value" in descriptor ? descriptor.value : undefined;
      };
      const verified = ownData("verified");
      if (verified === true) return { verified: true };
      // Trust the reason only from a well-formed failure. A result whose `verified` is any
      // hostile truthy value is malformed, and nothing in it -- including a plausible-looking
      // reason -- should reach the user.
      const reason = ownData("reason");
      if (verified === false && typeof reason === "string" && (modelProbeFailureReasons as readonly string[]).includes(reason)) {
        return { verified: false, reason: reason as ModelProbeFailureReason };
      }
    }
  } catch { /* a hostile result is an unverified result */ }
  return { verified: false };
}

export class ModelVerificationError extends Error {
  constructor(model?: Pick<CatalogModel, "provider" | "id" | "displayName">, command: VerificationCommand = "init", reason?: ModelProbeFailureReason) {
    const detail = model === undefined || reason === undefined ? undefined : describeProbeFailure(model.provider, reason);
    super(model === undefined
      ? MODEL_VERIFICATION_FAILED_MESSAGE
      : detail === undefined
        ? `Model access could not be verified for ${model.displayName} (${model.provider}). ${verificationGuidance(command)}`
        : `Model access could not be verified for ${model.displayName} (${model.provider}): ${detail}. ${verificationGuidance(command)}`);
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
      if (options.probeAccess === undefined) throw new ModelVerificationError(model);
      const outcome = interpretProbeResult(await options.probeAccess(model));
      if (!outcome.verified) throw new ModelVerificationError(model, "init", outcome.reason);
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
