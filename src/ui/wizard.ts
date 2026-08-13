import { confirm, select } from "@inquirer/prompts";
import type { ProjectConfig, ProviderId, RoleId } from "../config/schema.js";

export interface WizardModelChoice {
  provider: ProviderId;
  model: string;
  label: string;
  recommended: boolean;
  availability: "verified" | "known";
}

export interface WizardIO {
  environmentDetected(): Promise<void>;
  providerHealth(): Promise<void>;
  selectModel(prompt: { role: RoleId; choices: readonly WizardModelChoice[]; showingAll: boolean }): Promise<string | null>;
  selectProfile(current?: ProjectConfig["profile"]): Promise<ProjectConfig["profile"] | null>;
  confirmProbe(choice: WizardModelChoice): Promise<boolean>;
  disclose(config: ProjectConfig): Promise<void>;
  confirmSave(config: ProjectConfig): Promise<boolean>;
  configure(current: ProjectConfig): Promise<WizardConfigureChanges | null>;
}

export interface WizardConfigureChanges {
  profile?: ProjectConfig["profile"];
  roles?: Partial<ProjectConfig["roles"]>;
}

export function createPromptWizardIO(): WizardIO {
  return {
    environmentDetected: () => Promise.resolve(),
    providerHealth: () => Promise.resolve(),
    selectModel: async prompt => select({
      message: `Select the ${prompt.role} model`,
      choices: [
        ...prompt.choices.map(choice => ({ name: `${choice.label}${choice.recommended ? " (recommended)" : ""}`, value: choice.model })),
        ...(prompt.showingAll ? [] : [{ name: "Show all compatible models", value: "show-all" }])
      ]
    }),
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
    disclose: config => { process.stdout.write(`Selected profile: ${config.profile}. Provider access checks may incur provider charges.\n`); return Promise.resolve(); },
    confirmSave: config => confirm({ message: `Save ${config.profile} configuration?`, default: false }),
    configure: async current => {
      const profile = await select({
        message: "Select a workflow profile",
        default: current.profile,
        choices: [
          { name: "Focused", value: "focused" },
          { name: "Standard", value: "standard" },
          { name: "Full council", value: "full-council" }
        ]
      });
      return { profile };
    }
  };
}
