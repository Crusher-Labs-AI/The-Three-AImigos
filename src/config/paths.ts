import { join } from "node:path";

export function configDirectory(root: string): string {
  return join(root, ".three-aimigos");
}

export function configPath(root: string): string {
  return join(configDirectory(root), "config.json");
}

export function statePath(root: string): string {
  return join(configDirectory(root), "state.json");
}

export function runsPath(root: string): string {
  return join(configDirectory(root), "runs");
}

export function dashboardPath(root: string): string {
  return join(configDirectory(root), "dashboard");
}

export function dashboardCurrentPath(root: string): string {
  return join(dashboardPath(root), "current.json");
}
