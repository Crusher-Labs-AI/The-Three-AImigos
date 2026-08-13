#!/usr/bin/env node
import { pathToFileURL } from "node:url";
import { readFile } from "node:fs/promises";
import { Command } from "commander";
import packageJson from "../package.json" with { type: "json" };
import { runDoctor, type HealthDependencies, type HealthReport } from "./application/doctor.js";
import { runStatus } from "./application/status.js";
import { refreshModels, type ModelsRefreshResult } from "./application/models.js";
import { refreshCatalog } from "./catalog/catalog.js";
import { statePath } from "./config/paths.js";
import { MachineStateSchema } from "./config/schema.js";
import { loadProjectConfig } from "./config/store.js";
import { createDefaultProviderRegistry } from "./providers/registry.js";
import { runProcess } from "./runtime/process-runner.js";
import { presentReport } from "./ui/presenter.js";

export interface CliServices {
  doctor(): Promise<HealthReport>;
  status(): Promise<HealthReport>;
  refreshModels(options: { allowProbe: boolean }): Promise<ModelsRefreshResult>;
}
export interface CliOptions { services: CliServices; write(value: string): void }

export function createDefaultCliServices(root: string = process.cwd()): CliServices {
  const registry = createDefaultProviderRegistry();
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
    refreshModels: options => refreshModels(options, { refresh: async () => ({ refreshed: (await refreshCatalog()).models.length }) })
  };
}

export function createProgram(options: CliOptions, state: { exitCode: number } = { exitCode: 0 }): Command {
  const program = new Command().name("three-aimigos").description("Configure and run The Three AIMigos").version(packageJson.version);
  program.configureOutput({ writeOut: value => { options.write(value); }, writeErr: value => { options.write(value); } });
  const reportCommand = (name: "doctor" | "status", service: () => Promise<HealthReport>): void => {
    program.command(name).option("--json").action(async (_commandOptions, command: Command) => {
      const report = await service(); state.exitCode = report.exitCode;
      options.write(presentReport(report, command.opts<{ json?: unknown }>().json === true ? "json" : "text"));
    });
  };
  reportCommand("doctor", () => options.services.doctor());
  reportCommand("status", () => options.services.status());
  program.command("models").command("refresh").option("--allow-probe").action(async (_commandOptions, command: Command) => {
    const result = await options.services.refreshModels({ allowProbe: command.opts<{ allowProbe?: unknown }>().allowProbe === true });
    options.write(`Models refreshed: ${String(result.refreshed)}\n`);
  });
  return program;
}

export async function runCli(arguments_: readonly string[], options: CliOptions): Promise<number> {
  if (arguments_.length === 1 && (arguments_[0] === "--version" || arguments_[0] === "-V")) {
    options.write(`${packageJson.version}\n`);
    return 0;
  }
  const state = { exitCode: 0 };
  await createProgram(options, state).parseAsync([...arguments_], { from: "user" });
  return state.exitCode;
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runCli(process.argv.slice(2), { services: createDefaultCliServices(), write: value => process.stdout.write(value) })
    .then(code => { process.exitCode = code; }, () => { process.exitCode = 2; });
}
