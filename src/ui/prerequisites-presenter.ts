import { sanitizePrerequisitesReport, type PrerequisiteCheck } from "../application/prerequisites.js";

const statusLabel = (status: PrerequisiteCheck["status"]): string => ({
  ready: "Ready",
  "install-required": "Install required",
  "auth-required": "Sign-in required",
  "verification-required": "Sign-in confirmation required",
  unknown: "Unavailable"
})[status];

export function presentPrerequisites(report: unknown, format: "text" | "json"): string {
  const safe = sanitizePrerequisitesReport(report);
  if (format === "json") return `${JSON.stringify(safe, null, 2)}\n`;
  const lines = [`Three Aimigos prerequisites: ${safe.overall === "ready" ? "Ready to initialize" : safe.overall === "action-required" ? "Action required" : "Diagnostic failure"}`];
  for (const item of safe.checks) {
    lines.push(`${item.label}: ${statusLabel(item.status)}${item.required ? " (required)" : " (optional)"}`);
    if (item.action !== null) lines.push(`  Next: ${item.action}`);
  }
  lines.push(safe.overall === "ready"
    ? "Next: Run three-aimigos install --host all, then three-aimigos init."
    : safe.overall === "action-required"
      ? "Next: Complete the required items above, then run three-aimigos prerequisites again."
      : "Next: Run three-aimigos prerequisites again. If it still fails, update the CLI and report the sanitized output.");
  return `${lines.join("\n")}\n`;
}
