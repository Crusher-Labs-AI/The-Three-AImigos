import type { HealthReport, ProviderReport } from "../application/doctor.js";

const statusLabel = (value: ProviderReport["status"]): string => ({ healthy: "Healthy", "install-required": "Install required", "auth-required": "Authentication required", unavailable: "Unavailable", unknown: "Unknown" })[value];
export function presentReport(report: HealthReport, format: "text" | "json"): string {
  if (format === "json") return `${JSON.stringify(report, null, 2)}\n`;
  const providers = [report.providers.anthropic, report.providers.openai, report.providers.google.selected, report.providers.google.alternate, report.providers.xai];
  const lines = [`Three AIMigos ${report.command}: ${report.overall === "healthy" ? "Healthy" : report.overall === "repairable" ? "Action required" : "Unsafe configuration"}`, `Configuration: ${report.config.status}`];
  for (const provider of providers) {
    lines.push(`${provider.label}: ${statusLabel(provider.status)}${provider.required ? " (required)" : " (optional)"}`);
    if (provider.status !== "healthy" && provider.recoveryCommand !== null) lines.push(`  Recovery: ${provider.recoveryCommand}`);
  }
  return `${lines.join("\n")}\n`;
}
