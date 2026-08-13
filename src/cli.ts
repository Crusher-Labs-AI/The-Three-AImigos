#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import { Command } from "commander";
import packageJson from "../package.json" with { type: "json" };
import { runDoctor, type HealthDependencies, type HealthReport } from "./application/doctor.js";
import { runStatus } from "./application/status.js";
import { refreshModels, type ModelsRefreshResult } from "./application/models.js";
import { refreshCatalog } from "./catalog/catalog.js";
import { officialModels } from "./catalog/official-models.js";
import { statePath } from "./config/paths.js";
import { MachineStateSchema } from "./config/schema.js";
import { loadProjectConfig } from "./config/store.js";
import { createDefaultProviderRegistry, type ProviderRegistry } from "./providers/registry.js";
import type { ProviderContext } from "./providers/types.js";
import { runProcess } from "./runtime/process-runner.js";
import { presentReport } from "./ui/presenter.js";
import { sanitizeHealthReport } from "./application/doctor.js";

export interface CliServices {
  doctor(): Promise<HealthReport>;
  status(): Promise<HealthReport>;
  refreshModels(options: { allowProbe: boolean }): Promise<ModelsRefreshResult>;
}
export interface CliOptions { services: CliServices; writeOut(value: string): void; writeErr?(value: string): void; writeError?(value: string): void }
export interface ProviderAccessDependencies { registry?: ProviderRegistry; context?: ProviderContext; candidates?: readonly { provider: "anthropic" | "openai" | "google-antigravity" | "google-gemini" | "xai"; id: string }[]; now?: () => string }

export function createDefaultCliServices(root: string = process.cwd(), access: ProviderAccessDependencies = {}): CliServices {
  const registry = access.registry ?? createDefaultProviderRegistry();
  const context = access.context ?? { cwd: root, runProcess };
  const health: HealthDependencies = {
    loadConfig: () => loadProjectConfig(root),
    inspectState: async () => {
      try { return MachineStateSchema.safeParse(JSON.parse(await readFile(statePath(root), "utf8")) as unknown).success ? "healthy" : "corrupt"; }
      catch (error) { return typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT" ? "healthy" : "corrupt"; }
    },
    detectProvider: async id => registry.get(id)?.detect({ cwd: root, runProcess }) ?? { provider: id, installed: false, auth: "unknown", recovery: ["install-provider"] }
  };
  const doctor = (): Promise<HealthReport> => runDoctor(health);
  return {
    doctor,
    status: () => runStatus({ inspect: () => doctor() }),
    refreshModels: options => refreshModels(options, { refresh: async ({ allowProbe }) => {
      if (!allowProbe) return { refreshed: (await refreshCatalog()).models.length };
      const candidates = access.candidates ?? officialModels;
      const observedAt = (access.now ?? (() => new Date().toISOString()))();
      const records = await Promise.all(candidates.map(async candidate => {
        let availability: "verified" | "unavailable" = "unavailable";
        const adapter = registry.get(candidate.provider);
        if (adapter !== undefined) {
          try {
            const result: unknown = await adapter.invoke({ role: "auditor", modelId: candidate.id, cwd: context.cwd, prompt: "Reply with OK.", timeoutMs: 10_000, readOnly: true });
            if (typeof result === "object" && result !== null && Reflect.get(result, "state") === "completed") availability = "verified";
          } catch { /* a failed probe is an unavailable model */ }
        }
        const official = officialModels.find(model => model.provider === candidate.provider && model.id === candidate.id);
        return { provider: candidate.provider, id: candidate.id, displayName: official?.displayName ?? candidate.id, availability, capabilities: official?.capabilities ?? {}, observedAt };
      }));
      const catalog = await refreshCatalog({ sources: [{ type: "account-discovery", load: () => Promise.resolve(records) }] });
      return { refreshed: catalog.models.length };
    } })
  };
}

export function createProgram(options: CliOptions, state: { exitCode: number } = { exitCode: 0 }): Command {
  const program = new Command().name("three-aimigos").description("Configure and run The Three AIMigos").version(packageJson.version).exitOverride();
  program.configureOutput({ writeOut: value => { options.writeOut(value); }, writeErr: () => {} });
  const reportCommand = (name: "doctor" | "status", service: () => Promise<HealthReport>): void => {
    program.command(name).option("--json").action(async (_commandOptions, command: Command) => {
      const report = sanitizeHealthReport(await service(), name); state.exitCode = report.exitCode;
      options.writeOut(presentReport(report, command.opts<{ json?: unknown }>().json === true ? "json" : "text"));
    });
  };
  reportCommand("doctor", () => options.services.doctor());
  reportCommand("status", () => options.services.status());
  program.command("models").command("refresh").option("--allow-probe").action(async (_commandOptions, command: Command) => {
    const result = await options.services.refreshModels({ allowProbe: command.opts<{ allowProbe?: unknown }>().allowProbe === true });
    if (!Number.isSafeInteger(result.refreshed) || result.refreshed < 0) throw new Error("Invalid refresh result");
    options.writeOut(`Models refreshed: ${String(result.refreshed)}\n`);
  });
  return program;
}

export async function runCli(arguments_: readonly string[], options: CliOptions): Promise<number> {
  if (arguments_.length === 1 && (arguments_[0] === "--version" || arguments_[0] === "-V")) {
    options.writeOut(`${packageJson.version}\n`);
    return 0;
  }
  const state = { exitCode: 0 };
  try {
    await createProgram(options, state).parseAsync([...arguments_], { from: "user" });
    return state.exitCode;
  } catch (error) {
    let exitCode: unknown;
    try { if (typeof error === "object" && error !== null) exitCode = Reflect.get(error, "exitCode"); } catch { /* hostile getter */ }
    if (exitCode === 0) return 0;
    const json = arguments_.some(argument => argument === "--json");
    const message = json ? '{"error":"command failed"}\n' : "Error: command failed\n";
    if (json) options.writeOut(message);
    else if (options.writeErr !== undefined) options.writeErr(message);
    else if (options.writeError !== undefined) options.writeError(message);
    else options.writeOut(message);
    return 2;
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  void runCli(process.argv.slice(2), { services: createDefaultCliServices(), writeOut: value => process.stdout.write(value), writeErr: value => process.stderr.write(value) })
    .then(code => { process.exitCode = code; }, () => { process.exitCode = 2; });
}
