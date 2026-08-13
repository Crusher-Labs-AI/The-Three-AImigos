import type { HealthReport } from "./doctor.js";

export interface StatusDependencies { inspect(options: { allowProbe: false }): Promise<HealthReport> }

export async function runStatus(dependencies: StatusDependencies): Promise<HealthReport> {
  const report = await dependencies.inspect({ allowProbe: false });
  return { ...report, command: "status" };
}
