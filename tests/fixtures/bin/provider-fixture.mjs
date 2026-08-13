/* global process */

const [operation = "status", role, modelId] = process.argv.slice(2);
const environment = process.env;

/** @param {string} value */
function write(value) {
  process.stdout.write(value);
}

function configuredExitCode() {
  const value = environment.PROVIDER_FIXTURE_EXIT_CODE;
  if (value === undefined) return 0;
  const exitCode = Number.parseInt(value, 10);
  return Number.isInteger(exitCode) && exitCode >= 0 ? exitCode : 64;
}

if (environment.PROVIDER_FIXTURE_MALFORMED === "1") {
  write("not-json");
} else if (operation === "version") {
  write(environment.PROVIDER_FIXTURE_VERSION ?? "1.0.0");
} else if (operation === "auth") {
  write(JSON.stringify({ auth: environment.PROVIDER_FIXTURE_AUTH ?? "authenticated" }));
} else if (operation === "models") {
  write(environment.PROVIDER_FIXTURE_MODELS ?? JSON.stringify([{
    provider: environment.PROVIDER_FIXTURE_PROVIDER ?? "anthropic",
    id: "fixture-model",
    displayName: "Fixture model",
    availability: "verified",
    capabilities: ["reasoning"]
  }]));
} else if (operation === "validate") {
  write(JSON.stringify({
    modelId: modelId ?? "fixture-model",
    availability: "verified",
    recovery: [],
    allowBillableProbe: environment.PROVIDER_FIXTURE_ALLOW_BILLABLE_PROBE === "true"
  }));
} else if (operation === "invoke") {
  write(JSON.stringify({
    output: environment.PROVIDER_FIXTURE_INVOKE ?? "fixture response",
    role: role ?? "architect",
    modelId: modelId ?? "fixture-model",
    readOnly: environment.PROVIDER_FIXTURE_READ_ONLY === "true"
  }));
} else {
  write(JSON.stringify({ error: "unknown operation" }));
  process.exitCode = 64;
}

process.exitCode ??= configuredExitCode();
