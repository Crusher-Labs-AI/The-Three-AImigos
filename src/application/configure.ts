import { ProjectConfigSchema, type ProjectConfig } from "../config/schema.js";
import { loadProjectConfig, saveProjectConfig } from "../config/store.js";
import type { WizardIO } from "../ui/wizard.js";
import { refreshCatalog } from "../catalog/catalog.js";
import type { CatalogModel, ModelCatalog } from "../catalog/types.js";
const explicitlyApproved = (value: unknown): boolean => value === true;

export interface ConfigureOptions { root: string; io: Pick<WizardIO, "configure" | "confirmSave" | "confirmProbe">; catalog?: ModelCatalog; probeAccess?: (model: CatalogModel) => Promise<boolean> }

export async function runConfigure(options: ConfigureOptions): Promise<ProjectConfig> {
  const current = await loadProjectConfig(options.root);
  const catalog = options.catalog ?? await refreshCatalog();
  const changes = await options.io.configure(current, catalog);
  if (changes === null) throw new Error("Configuration cancelled");
  if (changes.roles !== undefined) {
    for (const role of ["architect", "auditor", "visionary"] as const) {
      const assignment = changes.roles[role];
      if (assignment === undefined) continue;
      const model = catalog.get(assignment.provider, assignment.model);
      if (model === undefined || (model.availability !== "verified" && model.availability !== "known")) throw new Error("Selected model is not compatible");
      if (model.availability === "known") {
        const selected = { provider: model.provider, model: model.id, label: model.displayName, recommended: false, availability: "known" as const };
        if (!explicitlyApproved(await options.io.confirmProbe(selected)) || options.probeAccess === undefined || !explicitlyApproved(await options.probeAccess(model))) throw new Error(`${model.displayName} is not verified`);
        assignment.availability = "verified";
      } else if (assignment.availability !== "verified") throw new Error("Selected model is not compatible");
    }
  }
  const candidate = ProjectConfigSchema.parse({
    ...current,
    ...changes,
    roles: { ...current.roles, ...(changes.roles ?? {}) }
  });
  if (!explicitlyApproved(await options.io.confirmSave(candidate))) throw new Error("Configuration cancelled");
  await saveProjectConfig(options.root, candidate);
  return candidate;
}
