import { z } from "zod";

import { ProjectConfigSchema } from "../config/schema.js";
import { ProviderStatusSchema } from "../providers/types.js";

export type PrerequisiteId = "node" | "git" | "anthropic" | "openai" | "google-gemini" | "xai";
export type PrerequisiteStatus = "ready" | "install-required" | "auth-required" | "verification-required" | "unknown";
export type PrerequisiteProviderId = Exclude<PrerequisiteId, "node" | "git">;

export interface PrerequisiteCheck {
  id: PrerequisiteId;
  label: string;
  required: boolean;
  status: PrerequisiteStatus;
  action: string | null;
}

export type ProviderRequirement =
  | { mode: "bootstrap"; minimum: 3; total: 4 }
  | { mode: "configured"; providers: readonly PrerequisiteProviderId[] };

export interface PrerequisitesReport {
  schemaVersion: 2;
  command: "prerequisites";
  overall: "ready" | "action-required" | "unsafe";
  exitCode: 0 | 1 | 2;
  providerRequirement: ProviderRequirement;
  checks: readonly PrerequisiteCheck[];
}

export interface PrerequisitesDependencies {
  nodeVersion: string;
  loadConfig?: () => Promise<unknown>;
  gitInstalled: () => Promise<"installed" | "missing" | "unknown">;
  detectProvider: (provider: PrerequisiteProviderId) => Promise<unknown>;
}

const definitions: Readonly<Record<PrerequisiteId, { label: string; install: string; authenticate: string; verify: string }>> = {
  node: {
    label: "Node.js 22+",
    install: "Install Node.js 22 or later from https://nodejs.org/",
    authenticate: "",
    verify: ""
  },
  git: {
    label: "Git",
    install: "Install Git from https://git-scm.com/downloads",
    authenticate: "",
    verify: ""
  },
  anthropic: {
    label: "Claude Code",
    install: "Install Claude Code: https://code.claude.com/docs/en/installation",
    authenticate: "Run claude and complete sign-in, then run three-aimigos prerequisites again.",
    verify: "Run claude auth status or claude, complete sign-in if prompted, then run three-aimigos prerequisites again."
  },
  openai: {
    label: "Codex / ChatGPT",
    install: "Install Codex: npm install -g @openai/codex",
    authenticate: "Run codex and complete sign-in, then run three-aimigos prerequisites again.",
    verify: "Run codex login status or codex, complete sign-in if prompted, then run three-aimigos prerequisites again."
  },
  "google-gemini": {
    label: "Gemini CLI",
    install: "Install Gemini CLI: npm install -g @google/gemini-cli",
    authenticate: "Run gemini and complete sign-in, then run three-aimigos prerequisites again.",
    verify: "Run gemini once to complete sign-in. Three AImigos verifies model access during init or configure only after explicit approval."
  },
  xai: {
    label: "Grok Build",
    install: "Install Grok Build from https://x.ai/cli, reopen the terminal, then run grok --version.",
    authenticate: "Run grok login, then grok models, and rerun three-aimigos prerequisites.",
    verify: "Run grok models and confirm the intended model is listed before configuring xAI."
  }
};

const prerequisiteIds = ["node", "git", "anthropic", "openai", "google-gemini", "xai"] as const;
const providerIds = ["anthropic", "openai", "google-gemini", "xai"] as const;
const bootstrapRequirement: ProviderRequirement = Object.freeze({ mode: "bootstrap", minimum: 3, total: 4 });
const trustedRequirements = new WeakMap<object, ProviderRequirement>();
const ProviderRequirementSchema = z.discriminatedUnion("mode", [
  z.object({ mode: z.literal("bootstrap"), minimum: z.literal(3), total: z.literal(4) }).strict(),
  z.object({ mode: z.literal("configured"), providers: z.array(z.enum(providerIds)).min(1).max(4) }).strict()
]);
const PrerequisitesReportSchema = z.object({
  schemaVersion: z.literal(2),
  command: z.literal("prerequisites"),
  overall: z.enum(["ready", "action-required", "unsafe"]),
  exitCode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  providerRequirement: ProviderRequirementSchema,
  checks: z.array(z.object({
    id: z.enum(prerequisiteIds),
    label: z.string(),
    required: z.boolean(),
    status: z.enum(["ready", "install-required", "auth-required", "verification-required", "unknown"]),
    action: z.string().nullable()
  }).strict())
}).strict();

function check(id: PrerequisiteId, status: PrerequisiteStatus, required: boolean): PrerequisiteCheck {
  const definition = definitions[id];
  const action = status === "ready" || status === "unknown" ? null
    : status === "install-required" ? definition.install
      : status === "auth-required" ? definition.authenticate
        : definition.verify;
  return { id, label: definition.label, required, status, action };
}

const providerUsableForBootstrap = (item: PrerequisiteCheck): boolean => item.status === "ready"
  || (item.id === "google-gemini" && item.status === "verification-required");

const blocksConfiguredProject = (item: PrerequisiteCheck): boolean => item.required
  && (item.status === "install-required" || item.status === "auth-required" || (item.id !== "google-gemini" && item.status === "verification-required"));

function reportState(checks: readonly PrerequisiteCheck[], requirement: ProviderRequirement): Pick<PrerequisitesReport, "overall" | "exitCode"> {
  const platformChecks = checks.filter(item => item.id === "node" || item.id === "git");
  if (platformChecks.some(item => item.status === "unknown")) return { overall: "unsafe", exitCode: 2 };

  const providerChecks = checks.filter((item): item is PrerequisiteCheck & { id: PrerequisiteProviderId } => item.id !== "node" && item.id !== "git");
  let providerState: "ready" | "action-required" | "unsafe";
  if (requirement.mode === "bootstrap") {
    const usable = providerChecks.filter(providerUsableForBootstrap).length;
    const recoverable = providerChecks.filter(item => !providerUsableForBootstrap(item) && item.status !== "unknown").length;
    providerState = usable >= requirement.minimum ? "ready"
      : usable + recoverable >= requirement.minimum ? "action-required"
        : "unsafe";
  } else {
    const required = providerChecks.filter(item => item.required);
    providerState = required.some(item => item.status === "unknown") ? "unsafe"
      : required.some(blocksConfiguredProject) ? "action-required"
        : "ready";
  }

  if (providerState === "unsafe") return { overall: "unsafe", exitCode: 2 };
  const platformBlocked = platformChecks.some(item => item.status !== "ready");
  return platformBlocked || providerState === "action-required"
    ? { overall: "action-required", exitCode: 1 }
    : { overall: "ready", exitCode: 0 };
}

function fallbackReport(): PrerequisitesReport {
  const checks = prerequisiteIds.map(id => check(id, "unknown", id === "node" || id === "git"));
  return registerReport({ schemaVersion: 2, command: "prerequisites", overall: "unsafe", exitCode: 2, providerRequirement: bootstrapRequirement, checks });
}

function canonicalRequirement(value: z.infer<typeof ProviderRequirementSchema>): ProviderRequirement | null {
  if (value.mode === "bootstrap") return bootstrapRequirement;
  const providers = providerIds.filter(id => value.providers.includes(id));
  if (providers.length !== value.providers.length || providers.some((id, index) => value.providers[index] !== id)) return null;
  return Object.freeze({ mode: "configured", providers: Object.freeze(providers) });
}

function sameRequirement(left: ProviderRequirement, right: ProviderRequirement): boolean {
  if (left.mode !== right.mode) return false;
  if (left.mode === "bootstrap" || right.mode === "bootstrap") return left.mode === right.mode;
  return left.providers.length === right.providers.length && left.providers.every((id, index) => right.providers[index] === id);
}

function registerReport(report: PrerequisitesReport): PrerequisitesReport {
  const requirement = report.providerRequirement.mode === "bootstrap"
    ? bootstrapRequirement
    : Object.freeze({ mode: "configured" as const, providers: Object.freeze([...report.providerRequirement.providers]) });
  const registered = requirement === report.providerRequirement ? report : { ...report, providerRequirement: requirement };
  trustedRequirements.set(registered, requirement);
  return registered;
}

export function sanitizePrerequisitesReport(value: unknown): PrerequisitesReport {
  try {
    const expectedRequirement = typeof value === "object" && value !== null ? trustedRequirements.get(value) : undefined;
    if (expectedRequirement === undefined) return fallbackReport();
    const parsed = PrerequisitesReportSchema.safeParse(value);
    if (!parsed.success || parsed.data.checks.length !== prerequisiteIds.length) return fallbackReport();
    const requirement = canonicalRequirement(parsed.data.providerRequirement);
    if (requirement === null || !sameRequirement(requirement, expectedRequirement)) return fallbackReport();
    const checks: PrerequisiteCheck[] = [];
    for (const id of prerequisiteIds) {
      const matching = parsed.data.checks.filter(item => item.id === id);
      if (matching.length !== 1) return fallbackReport();
      const item = matching[0];
      if (item === undefined) return fallbackReport();
      const required = id === "node" || id === "git"
        || (requirement.mode === "configured" && requirement.providers.includes(id));
      const canonical = check(id, item.status, required);
      if (item.label !== canonical.label || item.required !== canonical.required || item.action !== canonical.action) return fallbackReport();
      checks.push(canonical);
    }
    const state = reportState(checks, requirement);
    if (parsed.data.overall !== state.overall || parsed.data.exitCode !== state.exitCode) return fallbackReport();
    return registerReport({ schemaVersion: 2, command: "prerequisites", ...state, providerRequirement: requirement, checks });
  } catch {
    return fallbackReport();
  }
}

function hasNode22(version: string): boolean {
  const match = /^v?(\d+)\./.exec(version.trim());
  return match !== null && Number(match[1]) >= 22;
}

async function providerStatus(id: PrerequisiteProviderId, detectProvider: PrerequisitesDependencies["detectProvider"]): Promise<PrerequisiteStatus> {
  try {
    const parsed = ProviderStatusSchema.safeParse(await detectProvider(id));
    if (!parsed.success || parsed.data.provider !== id) return "unknown";
    const status = parsed.data;
    const retryOnly = status.recovery.length === 1 && status.recovery[0] === "retry";
    const noRecovery = status.recovery.length === 0;
    if (!status.installed) return retryOnly || status.health === "unavailable" ? "unknown" : "install-required";
    if (status.auth === "authenticated") return noRecovery && (status.health === undefined || status.health === "healthy") ? "ready" : "unknown";
    if (status.auth === "unauthenticated") {
      return status.recovery.length === 1 && status.recovery[0] === "authenticate" && (status.health === undefined || status.health === "unavailable")
        ? "auth-required" : "unknown";
    }
    return status.recovery.length === 1 && (status.recovery[0] === "authenticate" || status.recovery[0] === "retry")
      ? "verification-required" : "unknown";
  } catch {
    return "unknown";
  }
}

async function configuredRequirement(loadConfig: PrerequisitesDependencies["loadConfig"]): Promise<{ requirement: ProviderRequirement; unsafe: boolean }> {
  if (loadConfig === undefined) return { requirement: bootstrapRequirement, unsafe: false };
  try {
    const parsed = ProjectConfigSchema.safeParse(await loadConfig());
    if (!parsed.success) return { requirement: bootstrapRequirement, unsafe: true };
    const configured = new Set(Object.values(parsed.data.roles).map(role => role.provider));
    if (configured.has("google-antigravity")) return { requirement: bootstrapRequirement, unsafe: true };
    const providers = providerIds.filter(id => configured.has(id));
    return providers.length === 0
      ? { requirement: bootstrapRequirement, unsafe: true }
      : { requirement: Object.freeze({ mode: "configured", providers: Object.freeze(providers) }), unsafe: false };
  } catch (error) {
    let code: unknown;
    try { if (typeof error === "object" && error !== null) code = Reflect.get(error, "code"); } catch { /* hostile getter */ }
    return { requirement: bootstrapRequirement, unsafe: code !== "ENOENT" };
  }
}

export async function runPrerequisites(dependencies: PrerequisitesDependencies): Promise<PrerequisitesReport> {
  const resolved = await configuredRequirement(dependencies.loadConfig);
  if (resolved.unsafe) return fallbackReport();
  const [git, anthropic, openai, gemini, xai] = await Promise.all([
    dependencies.gitInstalled().catch(() => "unknown" as const),
    providerStatus("anthropic", dependencies.detectProvider),
    providerStatus("openai", dependencies.detectProvider),
    providerStatus("google-gemini", dependencies.detectProvider),
    providerStatus("xai", dependencies.detectProvider)
  ]);
  const requiredProviders = resolved.requirement.mode === "configured" ? new Set(resolved.requirement.providers) : new Set<PrerequisiteProviderId>();
  const checks = [
    check("node", hasNode22(dependencies.nodeVersion) ? "ready" : "install-required", true),
    check("git", git === "installed" ? "ready" : git === "missing" ? "install-required" : "unknown", true),
    check("anthropic", anthropic, requiredProviders.has("anthropic")),
    check("openai", openai, requiredProviders.has("openai")),
    check("google-gemini", gemini, requiredProviders.has("google-gemini")),
    check("xai", xai, requiredProviders.has("xai"))
  ];
  const state = reportState(checks, resolved.requirement);
  return registerReport({ schemaVersion: 2, command: "prerequisites", ...state, providerRequirement: resolved.requirement, checks });
}
