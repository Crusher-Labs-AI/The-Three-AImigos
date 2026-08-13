import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { describe, expect, it } from "vitest";

import { runProcess } from "../../src/runtime/process-runner.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const fixture = (name: string): string => resolve(root, "tests/fixtures/bin", name);

describe("provider process boundary", () => {
  it("passes hostile text as one argument without shell expansion", async () => {
    const hostileArgument = "$(whoami); & echo injected";
    const result = await runProcess({
      command: process.execPath,
      args: [fixture("echo-args.mjs"), hostileArgument],
      cwd: root,
      timeoutMs: 2_000
    });

    expect(JSON.parse(result.stdout)).toEqual([hostileArgument]);
    expect(result.exitCode).toBe(0);
    expect(result.timedOut).toBe(false);
  });

  it("does not expose inherited environment values through process output", async () => {
    const secretName = "THREE_AIMIGOS_INHERITED_SECRET";
    const previousValue = process.env[secretName];
    process.env[secretName] = "inherited-secret";

    try {
      const result = await runProcess({
        command: process.execPath,
        args: ["-e", `process.stdout.write(process.env.${secretName} ?? "missing")`],
        cwd: root,
        timeoutMs: 2_000
      });

      expect(result.stdout).toBe("missing");
    } finally {
      if (previousValue === undefined) {
        Reflect.deleteProperty(process.env, secretName);
      } else {
        process.env[secretName] = previousValue;
      }
    }
  });

  it("normalizes nonzero exits while preserving redacted diagnostics", async () => {
    const result = await runProcess({
      command: process.execPath,
      args: [
        "-e",
        "process.stdout.write('OPENAI_API_KEY=stdout-secret'); process.stderr.write('SERVICE_TOKEN=stderr-secret'); process.exit(17)"
      ],
      cwd: root,
      timeoutMs: 2_000
    });

    expect(result).toEqual({
      exitCode: 17,
      stdout: "OPENAI_API_KEY=[REDACTED]",
      stderr: "SERVICE_TOKEN=[REDACTED]",
      timedOut: false
    });
  });

  it("normalizes timeouts while preserving redacted diagnostics", async () => {
    const result = await runProcess({
      command: process.execPath,
      args: [
        "-e",
        "process.stdout.write('Authorization: Bearer timeout-secret'); process.stderr.write('password=timeout-password'); setTimeout(() => {}, 10_000)"
      ],
      cwd: root,
      timeoutMs: 250
    });

    expect(result).toEqual({
      exitCode: 1,
      stdout: "Authorization: [REDACTED]",
      stderr: "password=[REDACTED]",
      timedOut: true
    });
  });
});
