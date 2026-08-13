import { confirm, select } from "@inquirer/prompts";
import type { ProjectConfig, ProviderId, RoleId } from "../config/schema.js";
import type { ModelCatalog } from "../catalog/types.js";
import { recommendModels } from "../catalog/recommend.js";

export interface WizardEnvironment { root: string; platform: string; nodeVersion: string }
export interface WizardProviderHealth { providers: readonly { provider: ProviderId; status: string }[] }

export interface WizardModelChoice {
  provider: ProviderId;
  model: string;
  label: string;
  recommended: boolean;
  availability: "verified" | "known";
}

export interface WizardIO {
  environmentDetected(environment: WizardEnvironment): Promise<void>;
  providerHealth(health: WizardProviderHealth): Promise<void>;
  selectModel(prompt: { role: RoleId; choices: readonly WizardModelChoice[]; showingAll: boolean }): Promise<string | null>;
  selectProfile(current?: ProjectConfig["profile"]): Promise<ProjectConfig["profile"] | null>;
  confirmProbe(choice: WizardModelChoice): Promise<boolean>;
  disclose(config: ProjectConfig): Promise<void>;
  confirmSave(config: ProjectConfig): Promise<boolean>;
  configure(current: ProjectConfig, catalog: ModelCatalog): Promise<WizardConfigureChanges | null>;
}

export interface WizardConfigureChanges {
  profile?: ProjectConfig["profile"];
  roles?: Partial<ProjectConfig["roles"]>;
}

export const modelChoiceValue = (choice: Pick<WizardModelChoice, "provider" | "model">): string => `${choice.provider}\0${choice.model}`;

const choicesFor = (catalog: ModelCatalog, role: RoleId, architectProvider?: ProviderId): WizardModelChoice[] => recommendModels(role, catalog, architectProvider === undefined ? {} : { architectProvider })
  .map((entry, index) => ({ provider: entry.model.provider, model: entry.model.id, label: entry.model.displayName, recommended: index === 0, availability: entry.model.availability === "verified" ? "verified" : "known" }));

export function createPromptWizardIO(writeOut: (value: string) => void = () => {}): WizardIO {
  const promptModel = async (prompt: { role: RoleId; choices: readonly WizardModelChoice[]; showingAll: boolean }): Promise<string> => select({
    message: `Select the ${prompt.role} model`,
    choices: [
      ...prompt.choices.map(choice => ({ name: `${choice.label} (${choice.provider})${choice.recommended ? " (recommended)" : ""}`, value: modelChoiceValue(choice) })),
      ...(prompt.showingAll ? [] : [{ name: "Show all compatible models", value: "show-all" }])
    ]
  });
  return {
    environmentDetected: environment => { writeOut(`Environment: ${environment.root} | ${environment.platform} | Node ${environment.nodeVersion}\n`); return Promise.resolve(); },
    providerHealth: health => { writeOut(`Provider health:\n${health.providers.map(item => `- ${item.provider}: ${item.status}`).join("\n")}\n`); return Promise.resolve(); },
    selectModel: promptModel,
    selectProfile: current => select({
      message: "Select a workflow profile",
      default: current ?? "standard",
      choices: [
        { name: "Focused", value: "focused" },
        { name: "Standard", value: "standard" },
        { name: "Full council", value: "full-council" }
      ]
    }),
    confirmProbe: choice => confirm({ message: `Verify access to ${choice.label}? This may be billable.`, default: false }),
    disclose: config => { writeOut(`Selected profile: ${config.profile}\n${(["architect", "auditor", "visionary"] as const).map(role => `${role}: ${config.roles[role].provider} / ${config.roles[role].model} / ${config.roles[role].availability}`).join("\n")}\nProvider access checks may incur provider charges.\n`); return Promise.resolve(); },
    confirmSave: config => confirm({ message: `Save ${config.profile} configuration?`, default: false }),
    configure: async (current, catalog) => {
      const profile = await select({
        message: "Select a workflow profile",
        default: current.profile,
        choices: [
          { name: "Focused", value: "focused" },
          { name: "Standard", value: "standard" },
          { name: "Full council", value: "full-council" }
        ]
      });
      const roles = {} as ProjectConfig["roles"];
      for (const role of ["architect", "auditor", "visionary"] as const) {
        const options = choicesFor(catalog, role, role === "architect" ? undefined : roles.architect.provider);
        const selected = await promptModel({ role, choices: options, showingAll: true });
        const match = options.find(item => modelChoiceValue(item) === selected);
        if (match === undefined) return null;
        roles[role] = { provider: match.provider, model: match.model, availability: match.availability };
      }
      return { profile, roles };
    }
  };
}
