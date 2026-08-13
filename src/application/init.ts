import { refreshCatalog } from "../catalog/catalog.js";
import { recommendModels } from "../catalog/recommend.js";
import type { CatalogModel, ModelCatalog } from "../catalog/types.js";
import { ProjectConfigSchema, type ProjectConfig, type RoleId } from "../config/schema.js";
import { saveProjectConfig } from "../config/store.js";
import type { WizardIO, WizardModelChoice } from "../ui/wizard.js";

export interface InitOptions {
  root: string;
  io: WizardIO;
  catalog?: ModelCatalog;
  probeAccess?: (model: CatalogModel) => Promise<boolean>;
}

const roles = ["architect", "auditor", "visionary"] as const;

function choice(model: CatalogModel, recommended: boolean): WizardModelChoice {
  if (model.availability !== "verified" && model.availability !== "known") throw new Error("Model is not compatible");
  return { provider: model.provider, model: model.id, label: model.displayName, recommended, availability: model.availability };
}

async function selectRole(options: InitOptions, catalog: ModelCatalog, role: RoleId, architectProvider?: ProjectConfig["roles"]["architect"]["provider"]): Promise<ProjectConfig["roles"][RoleId]> {
  const ranked = recommendModels(role, catalog, architectProvider === undefined ? {} : { architectProvider });
  if (ranked.length === 0) throw new Error(`No compatible model for ${role}`);
  const all = ranked.map((entry, index) => choice(entry.model, index === 0));
  let selected = await options.io.selectModel({ role, choices: all.filter(item => item.recommended), showingAll: false });
  if (selected === "show-all") selected = await options.io.selectModel({ role, choices: all, showingAll: true });
  if (selected === null || selected === "show-all") throw new Error("Setup cancelled");
  const model = catalog.models.find(item => item.id === selected);
  if (model === undefined || !all.some(item => item.provider === model.provider && item.model === model.id)) throw new Error("Selected model is not compatible");
  let availability: "verified" | "known" = model.availability === "verified" ? "verified" : "known";
  if (availability === "known") {
    const approved = await options.io.confirmProbe(choice(model, all[0]?.model === model.id));
    if (!approved || options.probeAccess === undefined || !(await options.probeAccess(model))) throw new Error(`${model.displayName} is not verified`);
    availability = "verified";
  }
  return { provider: model.provider, model: model.id, availability };
}

export async function runInit(options: InitOptions): Promise<ProjectConfig> {
  await options.io.environmentDetected();
  await options.io.providerHealth();
  const catalog = options.catalog ?? await refreshCatalog();
  const assignments = {} as ProjectConfig["roles"];
  for (const role of roles) assignments[role] = await selectRole(options, catalog, role, role === "architect" ? undefined : assignments.architect.provider);
  const profile = await options.io.selectProfile();
  if (profile === null) throw new Error("Setup cancelled");
  const config = ProjectConfigSchema.parse({ schemaVersion: 1, profile, roles: assignments, requireCrossProviderAuditor: true, maxAuditRounds: 2, retention: "summary", allowFullCouncil: true });
  await options.io.disclose(config);
  if (!(await options.io.confirmSave(config))) throw new Error("Setup cancelled");
  await saveProjectConfig(options.root, config);
  return config;
}
