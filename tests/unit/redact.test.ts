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

  it.each([42, true, null, ["fixture-secret"], { nested: "fixture-secret" }])("preserves JSON events with a sensitive field containing %j", secret => {
    const event = { type: "item.completed", item: { type: "mcp_tool_call", arguments: { user_id: secret, limit: 3 } } };
    expect(JSON.parse(redactSensitiveText(JSON.stringify(event)))).toEqual({
      type: "item.completed", item: { type: "mcp_tool_call", arguments: { user_id: "[REDACTED]", limit: 3 } }
    });
  });

  it("redacts escaped credentials at the same depth as an unescaped receipt", () => {
    const receipt = JSON.stringify({ role: "architect", result: { token: "fixture-secret" } });
    const event = JSON.stringify({ type: "item.completed", item: { type: "agent_message", text: receipt } });
    const redacted = redactSensitiveText(event);
    expect(redacted).not.toContain("fixture-secret");
    expect((JSON.parse(redacted) as { item: { text: string } }).item.text).toBe(redactSensitiveText(receipt));
  });

  it("masks quoted assignments inside escaped output without losing line boundaries", () => {
    const output = 'OPENAI_API_KEY="first;second"\nstatus=failed';
    const event = JSON.stringify({ output });
    const redacted = redactSensitiveText(`warning preamble\r\n${event}\r\n`);
    expect(redacted).toBe(`warning preamble\r\n${JSON.stringify({ output: 'OPENAI_API_KEY="[REDACTED]"\nstatus=failed' })}\r\n`);
    expect(redactSensitiveText(redacted)).toBe(redacted);
  });

  it("preserves untouched JSON formatting used by final-message receipts", () => {
    const receipt = '{\n  "role": "architect",\n  "result": "complete"\n}\n';
    expect(redactSensitiveText(receipt)).toBe(receipt);
  });

  it.each([
    ['{"token":"fixture-secret","token":"[REDACTED]"}', { token: "[REDACTED]" }],
    ['{"message":"token=fixture-secret","message":"safe"}', { message: "safe" }],
    ['{"to\\u006ben":"fixture-secret","token":"[REDACTED]"}', { token: "[REDACTED]" }],
    ['{"details":{"password":"fixture-secret"},"details":null}', { details: null }]
  ])("does not expose sensitive bytes from discarded duplicate JSON members: %s", (input, expected) => {
    const text = input;
    const redacted = redactSensitiveText(text);
    expect(redacted).not.toContain("fixture-secret");
    expect(JSON.parse(redacted)).toEqual(expected);
    const event = JSON.stringify({ result: text });
    const redactedEvent = redactSensitiveText(event);
    expect(redactedEvent).not.toContain("fixture-secret");
    expect(JSON.parse((JSON.parse(redactedEvent) as { result: string }).result)).toEqual(expected);
    expect(redactSensitiveText(redactedEvent)).toBe(redactedEvent);
  });
});
