import { ProjectConfigSchema, ProviderIdSchema, type ProviderId } from "../config/schema.js";
import { recoveryStates, type ProviderStatus, type RecoveryState } from "../providers/types.js";

export type ReportExitCode = 0 | 1 | 2;
export type SafeProviderStatus = "healthy" | "install-required" | "auth-required" | "unavailable" | "unknown";
export type GoogleBackend = "google-antigravity" | "google-gemini";
export interface ProviderReport { provider: ProviderId; label: string; required: boolean; status: SafeProviderStatus; recoveryCommand: string | null }
export interface HealthReport {
  schemaVersion: 1;
  command: "doctor" | "status";
  overall: "healthy" | "repairable" | "unsafe";
  exitCode: ReportExitCode;
  config: { status: "healthy" | "invalid" | "unavailable" | "unsafe" };
  providers: {
    anthropic: ProviderReport; openai: ProviderReport;
    google: { selectedBackend: GoogleBackend | null; selected: ProviderReport; alternateBackend: GoogleBackend | null; alternate: ProviderReport };
    xai: ProviderReport;
  };
}

export interface HealthDependencies {
  loadConfig(): Promise<unknown>;
  inspectState(): Promise<"healthy" | "corrupt" | "unsafe">;
  detectProvider(id: ProviderId): Promise<unknown>;
}

const labels: Readonly<Record<ProviderId, string>> = {
  anthropic: "Anthropic", openai: "OpenAI", "google-antigravity": "Google Antigravity", "google-gemini": "Google Gemini", xai: "xAI"
};
const recoveryCommands: Readonly<Record<string, string>> = {
  "install-provider": "Install the provider CLI, then run three-aimigos doctor",
  authenticate: "Authenticate with the provider CLI, then run three-aimigos doctor",
  retry: "Run three-aimigos doctor again",
  "choose-model": "Run three-aimigos models refresh",
  "reconfigure-role": "Run three-aimigos configure",
  "reconfigure-google-backend": "Run three-aimigos configure",
  "continue-without-role": "Run three-aimigos configure",
  stop: "Review the configuration before continuing"
};

const fallback = (provider: ProviderId, required: boolean): ProviderReport => ({ provider, label: labels[provider], required, status: "unknown", recoveryCommand: "Run three-aimigos doctor again" });

function sanitizeStatus(expected: ProviderId, required: boolean, value: unknown): { report: ProviderReport; unsafe: boolean } {
  if (value === null || typeof value !== "object") return { report: fallback(expected, required), unsafe: false };
  const candidate = value as Partial<ProviderStatus>;
  if (!ProviderIdSchema.safeParse(candidate.provider).success || candidate.provider !== expected || typeof candidate.installed !== "boolean"
    || !["authenticated", "unauthenticated", "unknown"].includes(String(candidate.auth)) || !Array.isArray(candidate.recovery)) {
    return { report: fallback(expected, required), unsafe: true };
  }
  const recoveryValues: unknown[] = candidate.recovery;
  if (!recoveryValues.every((item): item is RecoveryState => typeof item === "string" && (recoveryStates as readonly string[]).includes(item))) {
    return { report: fallback(expected, required), unsafe: true };
  }
  const status: SafeProviderStatus = !candidate.installed ? "install-required" : candidate.auth === "unauthenticated" ? "auth-required" : candidate.auth === "authenticated" ? "healthy" : "unknown";
  const command = recoveryValues.map(item => recoveryCommands[item]).find((item): item is string => item !== undefined)
    ?? (status === "healthy" ? null : status === "install-required" ? "Install the provider CLI, then run three-aimigos doctor" : status === "auth-required" ? "Authenticate with the provider CLI, then run three-aimigos doctor" : "Run three-aimigos doctor again");
  return { report: { provider: expected, label: labels[expected], required, status, recoveryCommand: command }, unsafe: false };
}

function unselectedGoogle(id: GoogleBackend | null): ProviderReport {
  const provider = id ?? "google-gemini";
  return { provider, label: labels[provider], required: false, status: "unknown", recoveryCommand: null };
}

export async function runDoctor(dependencies: HealthDependencies): Promise<HealthReport> {
  let configStatus: HealthReport["config"]["status"] = "healthy";
  let selected: GoogleBackend | null = null;
  try {
    const parsed = ProjectConfigSchema.safeParse(await dependencies.loadConfig());
    if (!parsed.success) configStatus = "invalid";
    else {
      const google = [...new Set(Object.values(parsed.data.roles).map(role => role.provider).filter((id): id is GoogleBackend => id === "google-antigravity" || id === "google-gemini"))];
      if (google.length !== 1) configStatus = "invalid"; else selected = google[0] ?? null;
    }
  } catch (error) {
    configStatus = typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT" ? "unavailable" : "invalid";
  }
  try { if (await dependencies.inspectState() !== "healthy") configStatus = "unsafe"; } catch { configStatus = "unsafe"; }
  const alternate: GoogleBackend | null = selected === "google-gemini" ? "google-antigravity" : selected === "google-antigravity" ? "google-gemini" : null;
  const ids: ProviderId[] = selected === null || alternate === null ? ["anthropic", "openai", "xai"] : ["anthropic", "openai", selected, alternate, "xai"];
  const results = new Map<ProviderId, { report: ProviderReport; unsafe: boolean }>();
  await Promise.all(ids.map(async id => {
    try { results.set(id, sanitizeStatus(id, id !== "xai" && id !== alternate, await dependencies.detectProvider(id))); }
    catch { results.set(id, { report: fallback(id, id !== "xai" && id !== alternate), unsafe: false }); }
  }));
  const anthropic = results.get("anthropic")?.report ?? fallback("anthropic", true);
  const openai = results.get("openai")?.report ?? fallback("openai", true);
  const selectedResult = selected === null ? { report: unselectedGoogle(null), unsafe: false } : results.get(selected) ?? { report: fallback(selected, true), unsafe: false };
  const alternateResult = alternate === null ? { report: unselectedGoogle(null), unsafe: false } : results.get(alternate) ?? { report: fallback(alternate, false), unsafe: false };
  const xai = results.get("xai")?.report ?? fallback("xai", false);
  const unsafe = configStatus === "invalid" || configStatus === "unsafe" || [...results.values()].some(result => result.unsafe);
  const requiredHealthy = configStatus === "healthy" && [anthropic, openai, selectedResult.report].every(item => item.status === "healthy");
  const exitCode: ReportExitCode = unsafe ? 2 : requiredHealthy ? 0 : 1;
  return { schemaVersion: 1, command: "doctor", overall: exitCode === 0 ? "healthy" : exitCode === 1 ? "repairable" : "unsafe", exitCode,
    config: { status: configStatus }, providers: { anthropic, openai, google: { selectedBackend: selected, selected: selectedResult.report, alternateBackend: alternate, alternate: alternateResult.report }, xai } };
}
