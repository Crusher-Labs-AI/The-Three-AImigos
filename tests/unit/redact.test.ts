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
});
