import { readFile } from "node:fs/promises";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const setupPathScript = resolve("scripts", "setup-path.ps1");

describe("Windows PATH setup helper", () => {
  it("adds only verified command directories without disturbing unrelated PATH entries", async () => {
    const source = await readFile(setupPathScript, "utf8");

    expect(source).toMatch(/Test-Path(?:\s+-LiteralPath)?/);
    expect(source).toMatch(/\$env:Path\s*=/);
    expect(source).toMatch(/SetEnvironmentVariable\(\s*["']Path["']/);
    expect(source).toMatch(/EnvironmentVariableTarget\]::User/);
    expect(source).toMatch(/EnvironmentVariableTarget\]::Machine/);
    expect(source).toContain("OrdinalIgnoreCase");
    expect(source).toMatch(/Get-Command/);
    for (const command of ["node", "npm", "git", "claude", "codex", "gemini", "grok", "three-aimigos"]) {
      expect(source).toContain(`"${command}"`);
    }
    expect(source).toContain('Join-Path $env:USERPROFILE ".grok\\bin"');
    expect(source).toMatch(
      /if \(-not \[string\]::IsNullOrWhiteSpace\(\$npmPrefix\)\)\s*\{\s*Add-ExistingDirectory \$npmPrefix/
    );
    expect(source).toMatch(/& npm prefix -g/);
    expect(source).toMatch(/\$userKnownDirectories\s*=\s*New-PathDirectorySet @\(\$machinePath, \$userPath\)/);
    expect(source).toMatch(/return ,\$knownDirectories/);
    expect(source).toMatch(/\$MyInvocation\.InvocationName\s+-eq\s+["']\.["']/);
  });
});
