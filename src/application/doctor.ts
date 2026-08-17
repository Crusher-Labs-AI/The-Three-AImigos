import { z } from "zod";
import { ProjectConfigSchema, type ProviderId } from "../config/schema.js";
import { ProviderStatusSchema, type RecoveryState } from "../providers/types.js";

export type ReportExitCode = 0 | 1 | 2;
export type SafeProviderStatus = "healthy" | "install-required" | "auth-required" | "unavailable" | "unknown";
export type GoogleBackend = "google-antigravity" | "google-gemini";
export interface ProviderReport { provider: ProviderId; label: string; required: boolean; status: SafeProviderStatus; recoveryAction: RecoveryState | null; recoveryCommand: string | null }
export interface HealthReport {
  schemaVersion: 1;
  command: "doctor" | "status";
  overall: "healthy" | "repairable" | "unsafe";
  exitCode: ReportExitCode;
  config: { status: "healthy" | "invalid" | "unavailable" | "unsafe" };
  providers: {
    anthropic: ProviderReport; openai: ProviderReport;
    google: { selectedBackend: GoogleBackend | null; selected: ProviderReport | null; alternateBackend: GoogleBackend | null; alternate: ProviderReport | null };
    xai: ProviderReport;
  };
}

const ProviderReportSchema = z.object({ provider: z.enum(["anthropic", "openai", "google-antigravity", "google-gemini", "xai"]), label: z.string(), required: z.boolean(), status: z.enum(["healthy", "install-required", "auth-required", "unavailable", "unknown"]), recoveryAction: z.enum(["install-provider", "authenticate", "retry", "choose-model", "reconfigure-role", "reconfigure-google-backend", "continue-without-role", "stop"]).nullable(), recoveryCommand: z.string().nullable() }).strict();
export const HealthReportSchema = z.object({
  schemaVersion: z.literal(1), command: z.enum(["doctor", "status"]), overall: z.enum(["healthy", "repairable", "unsafe"]), exitCode: z.union([z.literal(0), z.literal(1), z.literal(2)]),
  config: z.object({ status: z.enum(["healthy", "invalid", "unavailable", "unsafe"]) }).strict(),
  providers: z.object({ anthropic: ProviderReportSchema, openai: ProviderReportSchema, google: z.object({ selectedBackend: z.enum(["google-antigravity", "google-gemini"]).nullable(), selected: ProviderReportSchema.nullable(), alternateBackend: z.enum(["google-antigravity", "google-gemini"]).nullable(), alternate: ProviderReportSchema.nullable() }).strict(), xai: ProviderReportSchema }).strict()
}).strict();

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

const validRecoveryAction = (provider: ProviderId, status: SafeProviderStatus, action: RecoveryState | null): boolean => status === "healthy" ? action === null
  : status === "install-required" ? action === "install-provider"
  : status === "auth-required" ? action === "authenticate"
  : status === "unknown" ? action === "retry" || action === "authenticate"
  : provider === "google-antigravity" || provider === "google-gemini" ? action === "reconfigure-google-backend" || action === "retry"
  : provider === "xai" ? action === "continue-without-role" || action === "retry"
  : action === "retry";
const canonicalProvider = (provider: ProviderId, required: boolean, status: SafeProviderStatus, recoveryAction: RecoveryState | null): ProviderReport => ({
  provider, label: labels[provider], required, status, recoveryAction, recoveryCommand: recoveryAction === null ? null : recoveryCommands[recoveryAction] ?? null
});
const fallback = (provider: ProviderId, required: boolean): ProviderReport => canonicalProvider(provider, required, "unknown", "retry");
const unsafeReport = (command: "doctor" | "status"): HealthReport => ({ schemaVersion: 1, command, overall: "unsafe", exitCode: 2, config: { status: "unsafe" }, providers: { anthropic: fallback("anthropic", true), openai: fallback("openai", true), google: { selectedBackend: null, selected: null, alternateBackend: null, alternate: null }, xai: fallback("xai", false) } });

export function sanitizeHealthReport(value: unknown, command?: "doctor" | "status"): HealthReport {
  try {
    const parsed = HealthReportSchema.safeParse(value);
    if (!parsed.success) return unsafeReport(command ?? "status");
    const data = parsed.data;
    const fixed = (report: ProviderReport, provider: ProviderId, required?: boolean): boolean => report.provider === provider
      && (required === undefined || report.required === required)
      && validRecoveryAction(provider, report.status, report.recoveryAction);
    const google = data.providers.google;
    const googlePaired = google.selectedBackend === null
      ? google.selected === null && google.alternateBackend === null && google.alternate === null
      : google.selected !== null && fixed(google.selected, google.selectedBackend, true)
        && google.alternateBackend === (google.selectedBackend === "google-gemini" ? "google-antigravity" : "google-gemini")
        && google.alternate !== null && fixed(google.alternate, google.alternateBackend);
    if (!fixed(data.providers.anthropic, "anthropic")
      || !fixed(data.providers.openai, "openai")
      || !fixed(data.providers.xai, "xai")
      || !googlePaired
      || ((data.config.status === "invalid" || data.config.status === "unavailable") && google.selectedBackend !== null)
    ) return unsafeReport(command ?? data.command);
    const providerReports = [data.providers.anthropic, data.providers.openai, data.providers.xai,
      ...(google.selected === null ? [] : [google.selected]), ...(google.alternate === null ? [] : [google.alternate])];
    const requiredReports = providerReports.filter(report => report.required);
    const requiredHealthy = data.config.status === "healthy" && requiredReports.length > 0
      && requiredReports.every(report => report.status === "healthy");
    const exitCode: ReportExitCode = data.config.status === "invalid" || data.config.status === "unsafe" ? 2 : requiredHealthy ? 0 : 1;
    const overallFor = (code: ReportExitCode): HealthReport["overall"] => code === 0 ? "healthy" : code === 1 ? "repairable" : "unsafe";
    // The producer may legitimately be stricter than this recomputation: runDoctor escalates to
    // exit code 2 when a provider status fails sanitization, and that escalation is not visible
    // in the sanitized rows. Reject a claim of better health than the data supports, and reject
    // an internally inconsistent verdict. Preserving a stricter verdict alongside the accurate
    // rows keeps one unverifiable provider from erasing an otherwise correct report.
    if (data.exitCode < exitCode || data.overall !== overallFor(data.exitCode)) return unsafeReport(command ?? data.command);
    const effectiveExitCode = data.exitCode;
    const overall = overallFor(effectiveExitCode);
    const canonical = (report: ProviderReport): ProviderReport => canonicalProvider(report.provider, report.required, report.status, report.recoveryAction);
    return {
      schemaVersion: 1, command: command ?? data.command, overall, exitCode: effectiveExitCode, config: { status: data.config.status },
      providers: {
        anthropic: canonical(data.providers.anthropic), openai: canonical(data.providers.openai),
        google: {
          selectedBackend: google.selectedBackend, selected: google.selected === null ? null : canonical(google.selected),
          alternateBackend: google.alternateBackend, alternate: google.alternate === null ? null : canonical(google.alternate)
        },
        xai: canonical(data.providers.xai)
      }
    };
  } catch { return unsafeReport(command ?? "status"); }
}

function sanitizeStatus(expected: ProviderId, required: boolean, value: unknown): { report: ProviderReport; unsafe: boolean } {
  let parsed: ReturnType<typeof ProviderStatusSchema.safeParse>;
  try { parsed = ProviderStatusSchema.safeParse(value); } catch { return { report: fallback(expected, required), unsafe: true }; }
  if (!parsed.success || parsed.data.provider !== expected) return { report: fallback(expected, required), unsafe: true };
  const candidate = parsed.data;
  const recoveryValues: RecoveryState[] = candidate.recovery;
  const oneOf = (...values: RecoveryState[]): boolean => recoveryValues.length === 1 && values.includes(recoveryValues[0] as RecoveryState);
  const googleRecovery = (expected === "google-antigravity" || expected === "google-gemini") && oneOf("reconfigure-google-backend");
  const transientRecovery = oneOf("retry") || googleRecovery;
  let status: SafeProviderStatus | undefined;
  let recoveryAction: RecoveryState | null = recoveryValues[0] ?? null;
  if (candidate.auth === "authenticated") {
    if (candidate.installed && (candidate.health === undefined || candidate.health === "healthy") && recoveryValues.length === 0) status = "healthy";
    else if (candidate.installed && candidate.health === "unavailable" && transientRecovery) status = "unavailable";
  } else if (!candidate.installed && candidate.auth === "unknown") {
    if (oneOf("install-provider") && (candidate.health === undefined || candidate.health === "unavailable")) status = "install-required";
    else if (expected === "xai" && required && (candidate.health === undefined || candidate.health === "unavailable" || candidate.health === "optional-unavailable") && oneOf("continue-without-role", "retry")) {
      status = "install-required";
      recoveryAction = "install-provider";
    }
    else if (expected === "xai" && (candidate.health === undefined || candidate.health === "optional-unavailable") && oneOf("continue-without-role", "retry")) status = "unavailable";
    else if (candidate.health === "unavailable" && transientRecovery) status = "unavailable";
    else if (candidate.health === undefined && oneOf("retry")) status = "unknown";
  } else if (candidate.installed && candidate.auth === "unauthenticated") {
    if ((candidate.health === undefined || candidate.health === "unavailable") && oneOf("authenticate")) status = "auth-required";
  } else if (candidate.installed && candidate.auth === "unknown") {
    if (candidate.health !== "healthy" && (candidate.health !== "optional-unavailable" || expected === "xai")
      && (oneOf("retry", "authenticate") || googleRecovery || (expected === "xai" && oneOf("continue-without-role")))) {
      status = candidate.health === "unavailable" || candidate.health === "optional-unavailable" ? "unavailable" : "unknown";
    }
  }
  if (status === undefined) return { report: fallback(expected, required), unsafe: true };
  if (!validRecoveryAction(expected, status, recoveryAction)) return { report: fallback(expected, required), unsafe: true };
  return { report: canonicalProvider(expected, required, status, recoveryAction), unsafe: false };
}

export async function runDoctor(dependencies: HealthDependencies): Promise<HealthReport> {
  let configStatus: HealthReport["config"]["status"] = "healthy";
  let selected: GoogleBackend | null = null;
  let requiredProviders = new Set<ProviderId>(["anthropic", "openai"]);
  try {
    const parsed = ProjectConfigSchema.safeParse(await dependencies.loadConfig());
    if (!parsed.success) configStatus = "invalid";
    else {
      requiredProviders = new Set(Object.values(parsed.data.roles).map(role => role.provider));
      const google = [...new Set(Object.values(parsed.data.roles).map(role => role.provider).filter((id): id is GoogleBackend => id === "google-antigravity" || id === "google-gemini"))];
      selected = google[0] ?? null;
    }
  } catch (error) {
    let code: unknown;
    try { if (typeof error === "object" && error !== null) code = Reflect.get(error, "code"); } catch { /* hostile getter */ }
    configStatus = code === "ENOENT" ? "unavailable" : "invalid";
  }
  try { if (await dependencies.inspectState() !== "healthy") configStatus = "unsafe"; } catch { configStatus = "unsafe"; }
  const alternate: GoogleBackend | null = selected === "google-gemini" ? "google-antigravity" : selected === "google-antigravity" ? "google-gemini" : null;
  const ids: ProviderId[] = selected === null || alternate === null ? ["anthropic", "openai", "xai"] : ["anthropic", "openai", selected, alternate, "xai"];
  const isRequired = (id: ProviderId): boolean => requiredProviders.has(id);
  const results = new Map<ProviderId, { report: ProviderReport; unsafe: boolean }>();
  await Promise.all(ids.map(async id => {
    try { results.set(id, sanitizeStatus(id, isRequired(id), await dependencies.detectProvider(id))); }
    catch { results.set(id, { report: fallback(id, isRequired(id)), unsafe: true }); }
  }));
  const anthropic = results.get("anthropic")?.report ?? fallback("anthropic", isRequired("anthropic"));
  const openai = results.get("openai")?.report ?? fallback("openai", isRequired("openai"));
  const selectedResult = selected === null ? { report: null, unsafe: false } : results.get(selected) ?? { report: fallback(selected, isRequired(selected)), unsafe: true };
  const alternateResult = alternate === null ? { report: null, unsafe: false } : results.get(alternate) ?? { report: fallback(alternate, isRequired(alternate)), unsafe: true };
  const xai = results.get("xai")?.report ?? fallback("xai", isRequired("xai"));
  const unsafe = configStatus === "invalid" || configStatus === "unsafe" || [...results.values()].some(result => result.unsafe);
  const providerReports = [anthropic, openai, xai, ...(selectedResult.report === null ? [] : [selectedResult.report]), ...(alternateResult.report === null ? [] : [alternateResult.report])];
  const requiredHealthy = configStatus === "healthy" && providerReports.some(item => item.required)
    && providerReports.filter(item => item.required).every(item => item.status === "healthy");
  const exitCode: ReportExitCode = unsafe ? 2 : requiredHealthy ? 0 : 1;
  return { schemaVersion: 1, command: "doctor", overall: exitCode === 0 ? "healthy" : exitCode === 1 ? "repairable" : "unsafe", exitCode,
    config: { status: configStatus }, providers: { anthropic, openai, google: { selectedBackend: selected, selected: selectedResult.report, alternateBackend: alternate, alternate: alternateResult.report }, xai } };
}
