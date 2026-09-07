import { z } from "zod";

export const ProviderDiagnosticCodeSchema = z.enum([
  "provider-result-invalid",
  "provider-identity-mismatch",
  "provider-invocation-failed",
  "provider-output-invalid",
  "role-response-invalid",
  "openai-stream-invalid-json",
  "openai-stream-invalid-event",
  "openai-stream-invalid-order",
  "openai-stream-unsafe",
  "openai-stream-terminal-missing",
  "openai-stream-message-missing",
  "openai-stream-message-blank",
  "openai-receipt-mismatch",
  "openai-receipt-missing",
  "xai-stream-invalid-json",
  "xai-stream-invalid-order",
  "xai-stream-model-mismatch",
  "xai-stream-terminal-invalid",
  "xai-stream-output-mismatch",
  "xai-stream-usage-invalid",
  // Gemini exits nonzero without a parseable output stream when its API call fails; the CLI
  // names the failure class on stderr. These classify that exit into an actionable category.
  // Raw process output never leaves the adapter -- only one of these fixed codes does.
  "gemini-exit-quota",
  "gemini-exit-auth",
  "gemini-exit-model-unavailable",
  "gemini-exit-usage",
  "gemini-exit-unavailable",
  "gemini-exit-network",
  "gemini-exit-untrusted-workspace"
]);

export type ProviderDiagnosticCode = z.infer<typeof ProviderDiagnosticCodeSchema>;
