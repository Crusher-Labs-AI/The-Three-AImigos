import { sanitizeHealthReport, type ProviderReport } from "../application/doctor.js";

const statusLabel = (value: ProviderReport["status"]): string => ({ healthy: "Healthy", "install-required": "Install required", "auth-required": "Authentication required", unavailable: "Unavailable", unknown: "Unknown" })[value];
export function presentReport(report: unknown, format: "text" | "json"): string {
  const safe = sanitizeHealthReport(report);
  if (format === "json") return `${JSON.stringify(safe, null, 2)}\n`;
  const providers = [safe.providers.anthropic, safe.providers.openai, safe.providers.google.selected, safe.providers.google.alternate, safe.providers.xai].filter((provider): provider is ProviderReport => provider !== null);
  const lines = [`Three AImigos ${safe.command}: ${safe.overall === "healthy" ? "Healthy" : safe.overall === "repairable" ? "Action required" : "Unsafe configuration"}`, `Configuration: ${safe.config.status}`];
  for (const provider of providers) {
    lines.push(`${provider.label}: ${statusLabel(provider.status)}${provider.required ? " (required)" : " (optional)"}`);
    if (provider.status !== "healthy" && provider.recoveryCommand !== null) lines.push(`  Recovery: ${provider.recoveryCommand}`);
  }
  return `${lines.join("\n")}\n`;
}
