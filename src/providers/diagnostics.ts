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
  "xai-stream-invalid-json",
  "xai-stream-invalid-order",
  "xai-stream-model-mismatch",
  "xai-stream-terminal-invalid",
  "xai-stream-output-mismatch",
  "xai-stream-usage-invalid"
]);

export type ProviderDiagnosticCode = z.infer<typeof ProviderDiagnosticCodeSchema>;
