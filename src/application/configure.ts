import { ProjectConfigSchema, type ProjectConfig } from "../config/schema.js";
import { loadProjectConfig, saveProjectConfig } from "../config/store.js";
import type { WizardIO } from "../ui/wizard.js";

export interface ConfigureOptions { root: string; io: Pick<WizardIO, "configure" | "confirmSave"> }

export async function runConfigure(options: ConfigureOptions): Promise<ProjectConfig> {
  const current = await loadProjectConfig(options.root);
  const changes = await options.io.configure(current);
  if (changes === null) throw new Error("Configuration cancelled");
  const candidate = ProjectConfigSchema.parse({
    ...current,
    ...changes,
    roles: { ...current.roles, ...(changes.roles ?? {}) }
  });
  if (!(await options.io.confirmSave(candidate))) throw new Error("Configuration cancelled");
  await saveProjectConfig(options.root, candidate);
  return candidate;
}
