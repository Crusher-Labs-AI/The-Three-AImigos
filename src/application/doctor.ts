import { z } from "zod";
import { ProjectConfigSchema, type ProviderId } from "../config/schema.js";
import { ProviderStatusSchema, type RecoveryState } from "../providers/types.js";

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
    google: { selectedBackend: GoogleBackend | null; selected: ProviderReport | null; alternateBackend: GoogleBackend | null; alternate: ProviderReport | null };
    xai: ProviderReport;
  };
}

const ProviderReportSchema = z.object({ provider: z.enum(["anthropic", "openai", "google-antigravity", "google-gemini", "xai"]), label: z.string(), required: z.boolean(), status: z.enum(["healthy", "install-required", "auth-required", "unavailable", "unknown"]), recoveryCommand: z.string().nullable() }).strict();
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

const fallback = (provider: ProviderId, required: boolean): ProviderReport => ({ provider, label: labels[provider], required, status: "unknown", recoveryCommand: "Run three-aimigos doctor again" });
const unsafeReport = (command: "doctor" | "status"): HealthReport => ({ schemaVersion: 1, command, overall: "unsafe", exitCode: 2, config: { status: "unsafe" }, providers: { anthropic: fallback("anthropic", true), openai: fallback("openai", true), google: { selectedBackend: null, selected: null, alternateBackend: null, alternate: null }, xai: fallback("xai", false) } });

export function sanitizeHealthReport(value: unknown, command?: "doctor" | "status"): HealthReport {
  try {
    const parsed = HealthReportSchema.safeParse(value);
    if (!parsed.success) return unsafeReport(command ?? "status");
    return HealthReportSchema.parse({ ...parsed.data, ...(command === undefined ? {} : { command }) });
  } catch { return unsafeReport(command ?? "status"); }
}

function sanitizeStatus(expected: ProviderId, required: boolean, value: unknown): { report: ProviderReport; unsafe: boolean } {
  let parsed: ReturnType<typeof ProviderStatusSchema.safeParse>;
  try { parsed = ProviderStatusSchema.safeParse(value); } catch { return { report: fallback(expected, required), unsafe: true }; }
  if (!parsed.success || parsed.data.provider !== expected) return { report: fallback(expected, required), unsafe: true };
  const candidate = parsed.data;
  const recoveryValues: RecoveryState[] = candidate.recovery;
  const healthy = candidate.installed && candidate.auth === "authenticated" && (candidate.health === undefined || candidate.health === "healthy") && recoveryValues.length === 0;
  const contradictory = candidate.health === "healthy" && (!candidate.installed || candidate.auth !== "authenticated" || recoveryValues.length > 0)
    || candidate.auth === "authenticated" && candidate.health !== undefined && candidate.health !== "healthy"
    || !candidate.installed && candidate.auth === "authenticated";
  if (contradictory) return { report: fallback(expected, required), unsafe: true };
  const status: SafeProviderStatus = healthy ? "healthy" : !candidate.installed ? "install-required" : candidate.auth === "unauthenticated" ? "auth-required" : candidate.health === "unavailable" || candidate.health === "optional-unavailable" ? "unavailable" : "unknown";
  const command = recoveryValues.map(item => recoveryCommands[item]).find((item): item is string => item !== undefined)
    ?? (status === "healthy" ? null : status === "install-required" ? "Install the provider CLI, then run three-aimigos doctor" : status === "auth-required" ? "Authenticate with the provider CLI, then run three-aimigos doctor" : "Run three-aimigos doctor again");
  return { report: { provider: expected, label: labels[expected], required, status, recoveryCommand: command }, unsafe: false };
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
    catch { results.set(id, { report: fallback(id, id !== "xai" && id !== alternate), unsafe: true }); }
  }));
  const anthropic = results.get("anthropic")?.report ?? fallback("anthropic", true);
  const openai = results.get("openai")?.report ?? fallback("openai", true);
  const selectedResult = selected === null ? { report: null, unsafe: false } : results.get(selected) ?? { report: fallback(selected, true), unsafe: true };
  const alternateResult = alternate === null ? { report: null, unsafe: false } : results.get(alternate) ?? { report: fallback(alternate, false), unsafe: true };
  const xai = results.get("xai")?.report ?? fallback("xai", false);
  const unsafe = configStatus === "invalid" || configStatus === "unsafe" || [...results.values()].some(result => result.unsafe);
  const requiredHealthy = configStatus === "healthy" && selectedResult.report !== null && [anthropic, openai, selectedResult.report].every(item => item.status === "healthy");
  const exitCode: ReportExitCode = unsafe ? 2 : requiredHealthy ? 0 : 1;
  return { schemaVersion: 1, command: "doctor", overall: exitCode === 0 ? "healthy" : exitCode === 1 ? "repairable" : "unsafe", exitCode,
    config: { status: configStatus }, providers: { anthropic, openai, google: { selectedBackend: selected, selected: selectedResult.report, alternateBackend: alternate, alternate: alternateResult.report }, xai } };
}
