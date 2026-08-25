import { describe, expect, it } from "vitest";

import { redactSensitiveText } from "../../src/runtime/redact.js";

describe("sensitive diagnostic redaction", () => {
  it("redacts bearer authorization and provider credential keys across case variants", () => {
    const value = [
      "Authorization: Bearer secret-value",
      "authorization: bearer another-secret",
      "OPENAI_API_KEY=sk-secret",
      "google_token: token-secret"
    ].join("\n");

    expect(redactSensitiveText(value)).toBe([
      "Authorization: [REDACTED]",
      "authorization: [REDACTED]",
      "OPENAI_API_KEY=[REDACTED]",
      "google_token: [REDACTED]"
    ].join("\n"));
  });

  it("redacts cookie headers across multiline and case variants", () => {
    const value = "Cookie: session=first-secret; theme=dark\nset-cookie: sid=second-secret; HttpOnly";

    expect(redactSensitiveText(value)).toBe("Cookie: [REDACTED]\nset-cookie: [REDACTED]");
  });

  it("redacts password-bearing connection URLs and strings", () => {
    const value = [
      "postgres://aimigo:database-secret@db.example.test/three",
      "Server=db.example.test;Password=connection-secret;Database=three",
      "password: quoted-secret"
    ].join("\n");

    expect(redactSensitiveText(value)).toBe([
      "postgres://aimigo:[REDACTED]@db.example.test/three",
      "Server=db.example.test;Password=[REDACTED];Database=three",
      "password: [REDACTED]"
    ].join("\n"));
  });

  it("redacts complete single- and double-quoted secrets containing semicolons", () => {
    const value = "Password='first;second';Database=three\r\nOPENAI_API_KEY=\"first;second\";status=failed";

    expect(redactSensitiveText(value)).toBe(
      "Password='[REDACTED]';Database=three\r\nOPENAI_API_KEY=\"[REDACTED]\";status=failed"
    );
  });

  it("redacts JSON cookie fields without changing adjacent diagnostics", () => {
    const value = [
      "{\"Cookie\":\"session=first\\\"second; theme=dark\",\"status\":\"failed\"}",
      "{\"Set-Cookie\":\"sid=secret; HttpOnly\",\"status\":\"failed\"}"
    ].join("\r\n");

    const redacted = redactSensitiveText(value);

    expect(redacted).toBe([
      "{\"Cookie\":\"[REDACTED]\",\"status\":\"failed\"}",
      "{\"Set-Cookie\":\"[REDACTED]\",\"status\":\"failed\"}"
    ].join("\r\n"));
    expect(redacted.split("\r\n").map((line) => JSON.parse(line) as unknown)).toEqual([
      { Cookie: "[REDACTED]", status: "failed" },
      { "Set-Cookie": "[REDACTED]", status: "failed" }
    ]);
  });

  it("redacts account fields from provider status output while preserving diagnostics", () => {
    const value = [
      "email: ava@example.test",
      "orgId=org-secret",
      "workspace_id: workspace-secret",
      "account: Ava Example",
      '{"email":"ava@example.test","orgId":"org-secret"}',
      "status=unavailable",
      "errorCode=E_PROVIDER_UNAVAILABLE"
    ].join("\n");

    expect(redactSensitiveText(value)).toBe([
      "email: [REDACTED]",
      "orgId=[REDACTED]",
      "workspace_id: [REDACTED]",
      "account: [REDACTED]",
      '{"email":"[REDACTED]","orgId":"[REDACTED]"}',
      "status=unavailable",
      "errorCode=E_PROVIDER_UNAVAILABLE"
    ].join("\n"));
  });

  // Regression for the live openai-stream-invalid-json failures: provider stdout is JSONL, one
  // event per physical line, with command output JSON-escaped inside string fields. Redaction
  // patterns that consume to end-of-line or across an unescaped double quote destroy the
  // line's structure, so a benign mention of an authorization header or a token assignment in
  // command output corrupted the whole event and failed the run. Redaction must stay within
  // JSON string content: secrets are still masked, structure always survives.
  it("preserves JSONL event structure while redacting header mentions in command output", () => {
    const line = JSON.stringify({
      type: "item.completed",
      item: {
        id: "item_3", type: "command_execution", command: "grep -r Authorization src",
        aggregated_output: "src/lib/api.ts:  headers: { Authorization: Bearer sk-live-1234 }",
        exit_code: 0, status: "completed"
      }
    });
    const stream = [line, JSON.stringify({ type: "turn.completed", model: "gpt-5.5" })].join("\n");
    const redacted = redactSensitiveText(stream);
    const lines = redacted.split("\n");
    expect(lines).toHaveLength(2);
    const parsed = lines.map(entry => JSON.parse(entry) as { item?: { aggregated_output?: string; exit_code?: number } });
    expect(redacted).not.toContain("sk-live-1234");
    expect(redacted).toContain("[REDACTED]");
    expect(parsed[0]?.item?.exit_code).toBe(0);
  });

  it("preserves the structural closing quote when a credential assignment ends a string field", () => {
    const line = JSON.stringify({
      type: "item.completed",
      item: { id: "item_4", type: "command_execution", command: "cat .env.example",
        aggregated_output: "ACCESS_TOKEN=eyJsample123", exit_code: 0, status: "completed" }
    });
    const redacted = redactSensitiveText(line);
    expect(redacted).not.toContain("eyJsample123");
    expect((JSON.parse(redacted) as { item: { aggregated_output: string } }).item.aggregated_output).toBe("ACCESS_TOKEN=[REDACTED]");
  });

  it("preserves structure when an account field ends a JSON-escaped string", () => {
    const line = JSON.stringify({ type: "item.completed", item: { id: "item_5", type: "command_execution", command: "git log -1", aggregated_output: "Author email: person@example.com", exit_code: 0, status: "completed" } });
    const redacted = redactSensitiveText(line);
    expect(redacted).not.toContain("person@example.com");
    expect(() => JSON.parse(redacted) as unknown).not.toThrow();
  });
});
