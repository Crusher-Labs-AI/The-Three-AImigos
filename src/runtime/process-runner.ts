import { execa } from "execa";

import { redactSensitiveText } from "./redact.js";

export interface ProcessRequest {
  command: string;
  args: readonly string[];
  cwd: string;
  input?: string;
  timeoutMs: number;
  env?: Readonly<Record<string, string>>;
  cancelSignal?: AbortSignal;
}

export interface ProcessResult {
  exitCode: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  canceled: boolean;
}

interface ProcessExecutorOptions {
  cwd: string;
  input?: string;
  cancelSignal?: AbortSignal;
  timeout: number;
  reject: false;
  shell: false;
  killDescendants: true;
  extendEnv: false;
  env: Record<string, string>;
}

interface ProcessExecutorResult {
  exitCode?: number;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  isCanceled: boolean;
}

export type ProcessExecutor = (
  command: string,
  args: readonly string[],
  options: ProcessExecutorOptions
) => Promise<ProcessExecutorResult>;

const executeWithExeca: ProcessExecutor = async (command, args, options) => execa(command, args, options);

export function createProcessRunner(execute: ProcessExecutor = executeWithExeca): (request: ProcessRequest) => Promise<ProcessResult> {
  return async (request: ProcessRequest): Promise<ProcessResult> => {
    const result = await execute(request.command, [...request.args], {
    cwd: request.cwd,
    ...(request.input === undefined ? {} : { input: request.input }),
    ...(request.cancelSignal === undefined ? {} : { cancelSignal: request.cancelSignal }),
    timeout: request.timeoutMs,
    reject: false,
    shell: false,
    killDescendants: true,
    extendEnv: false,
    env: request.env === undefined ? {} : { ...request.env }
    });

    return {
      exitCode: result.exitCode ?? 1,
      stdout: redactSensitiveText(result.stdout),
      stderr: redactSensitiveText(result.stderr),
      timedOut: result.timedOut,
      canceled: result.isCanceled
    };
  };
}

export const runProcess = createProcessRunner();
