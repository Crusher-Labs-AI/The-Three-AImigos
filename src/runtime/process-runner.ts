import { execa } from "execa";

import { redactSensitiveText } from "./redact.js";

export interface ProcessRequest {
  command: string;
  args: readonly string[];
  cwd: string;
  input?: string;
  timeoutMs: number;
  env?: Readonly<Record<string, string>>;
}

export interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
}

export async function runProcess(request: ProcessRequest): Promise<ProcessResult> {
  const result = await execa(request.command, [...request.args], {
    cwd: request.cwd,
    ...(request.input === undefined ? {} : { input: request.input }),
    timeout: request.timeoutMs,
    reject: false,
    shell: false,
    extendEnv: false,
    env: request.env === undefined ? {} : { ...request.env }
  });

  return {
    exitCode: result.exitCode ?? 1,
    stdout: redactSensitiveText(result.stdout),
    stderr: redactSensitiveText(result.stderr),
    timedOut: result.timedOut
  };
}
