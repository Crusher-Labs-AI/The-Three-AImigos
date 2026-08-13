import { sanitizeHealthReport, type HealthReport } from "./doctor.js";

export interface StatusDependencies { inspect(options: { allowProbe: false }): Promise<HealthReport> }

export async function runStatus(dependencies: StatusDependencies): Promise<HealthReport> {
  try { return sanitizeHealthReport(await dependencies.inspect({ allowProbe: false }), "status"); }
  catch { return sanitizeHealthReport(undefined, "status"); }
}
