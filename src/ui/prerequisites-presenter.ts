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
  const configured = safe.providerRequirement.mode === "configured";
  const readyLabel = configured ? "Configured providers ready" : "Ready to initialize";
  const actionLabel = configured ? "Configured provider action required" : "Action required";
  const lines = [`Three AImigos prerequisites: ${safe.overall === "ready" ? readyLabel : safe.overall === "action-required" ? actionLabel : "Diagnostic failure"}`];
  if (safe.providerRequirement.mode === "bootstrap") lines.push("Provider requirement: any 3 of 4 provider CLIs");
  for (const item of safe.checks) {
    const providerOption = safe.providerRequirement.mode === "bootstrap" && item.id !== "node" && item.id !== "git";
    lines.push(`${item.label}: ${statusLabel(item.status)}${providerOption ? " (provider option)" : item.required ? " (required)" : " (optional)"}`);
    if (item.action !== null) lines.push(`  Next: ${item.action}`);
  }
  lines.push(safe.overall === "ready"
    ? configured
      ? "Next: Run three-aimigos doctor to confirm project health."
      : "Next: Run three-aimigos install --host all, then three-aimigos init."
    : safe.overall === "action-required"
      ? configured
        ? "Next: Complete the required configured-provider items above, then run three-aimigos prerequisites again."
        : "Next: Complete enough items above to satisfy the provider requirement, then run three-aimigos prerequisites again."
      : "Next: Run three-aimigos prerequisites again. If it still fails, update the CLI and report the sanitized output.");
  return `${lines.join("\n")}\n`;
}
