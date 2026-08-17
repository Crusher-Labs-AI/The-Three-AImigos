import { z } from "zod";

import { ProviderStatusSchema } from "../providers/types.js";

export type PrerequisiteId = "node" | "git" | "anthropic" | "openai" | "google-gemini" | "xai";
export type PrerequisiteStatus = "ready" | "install-required" | "auth-required" | "verification-required" | "unknown";

export interface PrerequisiteCheck {
  id: PrerequisiteId;
  label: string;
  required: boolean;
  status: PrerequisiteStatus;
  action: string | null;
}

export interface PrerequisitesReport {
  schemaVersion: 1;
  command: "prerequisites";
  overall: "ready" | "action-required" | "unsafe";
  exitCode: 0 | 1 | 2;
  checks: readonly PrerequisiteCheck[];
}

export interface PrerequisitesDependencies {
  nodeVersion: string;
  gitInstalled: () => Promise<"installed" | "missing" | "unknown">;
  detectProvider: (provider: "anthropic" | "openai" | "google-gemini" | "xai") => Promise<unknown>;
}

const definitions: Readonly<Record<PrerequisiteId, { label: string; required: boolean; install: string; authenticate: string; verify: string }>> = {
  node: {
    label: "Node.js 22+", required: true,
    install: "Install Node.js 22 or later from https://nodejs.org/",
    authenticate: "",
    verify: ""
  },
  git: {
    label: "Git", required: true,
    install: "Install Git from https://git-scm.com/downloads",
    authenticate: "",
    verify: ""
  },
  anthropic: {
    label: "Claude Code", required: true,
    install: "Install Claude Code: https://code.claude.com/docs/en/installation",
    authenticate: "Run claude and complete sign-in, then run three-aimigos prerequisites again.",
    verify: "Run claude auth status or claude, complete sign-in if prompted, then run three-aimigos prerequisites again."
  },
  openai: {
    label: "Codex / ChatGPT", required: true,
    install: "Install Codex: npm install -g @openai/codex",
    authenticate: "Run codex and complete sign-in, then run three-aimigos prerequisites again.",
    verify: "Run codex login status or codex, complete sign-in if prompted, then run three-aimigos prerequisites again."
  },
  "google-gemini": {
    label: "Gemini CLI", required: true,
    install: "Install Gemini CLI: npm install -g @google/gemini-cli",
    authenticate: "Run gemini and complete sign-in, then run three-aimigos prerequisites again.",
    verify: "Run gemini once to complete sign-in. Three AImigos init then asks before making any potentially billable model-access probe."
  },
  xai: {
    label: "Grok Build", required: false,
    install: "Optional: install Grok Build from https://x.ai/cli, reopen the terminal, then run grok --version.",
    authenticate: "Optional: run grok login, then grok models, and rerun three-aimigos prerequisites.",
    verify: "Optional: run grok models and confirm the intended model is listed before configuring xAI."
  }
};

const prerequisiteIds = ["node", "git", "anthropic", "openai", "google-gemini", "xai"] as const;
const PrerequisitesReportSchema = z.object({
  schemaVersion: z.literal(1),
  command: z.literal("prerequisites"),
  overall: z.enum(["ready", "action-required", "unsafe"]),
  exitCode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  checks: z.array(z.object({
    id: z.enum(prerequisiteIds),
    label: z.string(),
    required: z.boolean(),
    status: z.enum(["ready", "install-required", "auth-required", "verification-required", "unknown"]),
    action: z.string().nullable()
  }).strict())
}).strict();

function check(id: PrerequisiteId, status: PrerequisiteStatus): PrerequisiteCheck {
  const definition = definitions[id];
  const action = status === "ready" || status === "unknown" ? null
    : status === "install-required" ? definition.install
      : status === "auth-required" ? definition.authenticate
        : definition.verify;
  return { id, label: definition.label, required: definition.required, status, action };
}

const blocksInitialization = (item: PrerequisiteCheck): boolean => item.required
  && (item.status === "install-required" || item.status === "auth-required" || (item.id !== "google-gemini" && item.status === "verification-required"));

function fallbackReport(): PrerequisitesReport {
  const checks = [
    check("node", "unknown"),
    check("git", "unknown"),
    check("anthropic", "unknown"),
    check("openai", "unknown"),
    check("google-gemini", "unknown"),
    check("xai", "unknown")
  ] as const;
  return { schemaVersion: 1, command: "prerequisites", overall: "unsafe", exitCode: 2, checks };
}

export function sanitizePrerequisitesReport(value: unknown): PrerequisitesReport {
  try {
    const parsed = PrerequisitesReportSchema.safeParse(value);
    if (!parsed.success || parsed.data.checks.length !== prerequisiteIds.length) return fallbackReport();
    const checks: PrerequisiteCheck[] = [];
    for (const id of prerequisiteIds) {
      const matching = parsed.data.checks.filter(item => item.id === id);
      if (matching.length !== 1) return fallbackReport();
      const item = matching[0];
      if (item === undefined) return fallbackReport();
      if (item.status === "unknown") return fallbackReport();
      const canonical = check(id, item.status);
      if (item.label !== canonical.label || item.required !== canonical.required || item.action !== canonical.action) return fallbackReport();
      checks.push(canonical);
    }
    const blocked = checks.some(blocksInitialization);
    const overall = blocked ? "action-required" : "ready";
    const exitCode = blocked ? 1 : 0;
    if (parsed.data.overall !== overall || parsed.data.exitCode !== exitCode) return fallbackReport();
    return { schemaVersion: 1, command: "prerequisites", overall, exitCode, checks };
  } catch {
    return fallbackReport();
  }
}

function hasNode22(version: string): boolean {
  const match = /^v?(\d+)\./.exec(version.trim());
  return match !== null && Number(match[1]) >= 22;
}

async function providerCheck(id: "anthropic" | "openai" | "google-gemini" | "xai", detectProvider: PrerequisitesDependencies["detectProvider"]): Promise<{ check: PrerequisiteCheck; unsafe: boolean }> {
  try {
    const parsed = ProviderStatusSchema.safeParse(await detectProvider(id));
    if (!parsed.success || parsed.data.provider !== id) return { check: check(id, "unknown"), unsafe: true };
    const status = parsed.data;
    const retryOnly = status.recovery.length === 1 && status.recovery[0] === "retry";
    const noRecovery = status.recovery.length === 0;
    if (!status.installed) {
      return retryOnly || status.health === "unavailable"
        ? { check: check(id, "unknown"), unsafe: true }
        : { check: check(id, "install-required"), unsafe: false };
    }
    if (status.auth === "authenticated") {
      return noRecovery && (status.health === undefined || status.health === "healthy")
        ? { check: check(id, "ready"), unsafe: false }
        : { check: check(id, "unknown"), unsafe: true };
    }
    if (status.auth === "unauthenticated") {
      return status.recovery.length === 1 && status.recovery[0] === "authenticate" && (status.health === undefined || status.health === "unavailable")
        ? { check: check(id, "auth-required"), unsafe: false }
        : { check: check(id, "unknown"), unsafe: true };
    }
    return status.recovery.length === 1 && (status.recovery[0] === "authenticate" || status.recovery[0] === "retry")
      ? { check: check(id, "verification-required"), unsafe: false }
      : { check: check(id, "unknown"), unsafe: true };
  } catch {
    return { check: check(id, "unknown"), unsafe: true };
  }
}

export async function runPrerequisites(dependencies: PrerequisitesDependencies): Promise<PrerequisitesReport> {
  const [git, anthropicResult, openaiResult, geminiResult, xaiResult] = await Promise.all([
    dependencies.gitInstalled().catch(() => "unknown" as const),
    providerCheck("anthropic", provider => dependencies.detectProvider(provider)),
    providerCheck("openai", provider => dependencies.detectProvider(provider)),
    providerCheck("google-gemini", provider => dependencies.detectProvider(provider)),
    providerCheck("xai", provider => dependencies.detectProvider(provider))
  ]);
  const checks = [
    check("node", hasNode22(dependencies.nodeVersion) ? "ready" : "install-required"),
    check("git", git === "installed" ? "ready" : git === "missing" ? "install-required" : "unknown"),
    anthropicResult.check,
    openaiResult.check,
    geminiResult.check,
    xaiResult.check
  ] as const;
  if (git === "unknown" || anthropicResult.unsafe || openaiResult.unsafe || geminiResult.unsafe || xaiResult.unsafe) {
    return { schemaVersion: 1, command: "prerequisites", overall: "unsafe", exitCode: 2, checks: checks.map(item => check(item.id, "unknown")) };
  }
  const blocked = checks.some(blocksInitialization);
  return { schemaVersion: 1, command: "prerequisites", overall: blocked ? "action-required" : "ready", exitCode: blocked ? 1 : 0, checks };
}
