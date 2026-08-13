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
