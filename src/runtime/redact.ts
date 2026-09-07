const REDACTED = "[REDACTED]";

// These patterns handle plain text and malformed provider output. Valid JSON is redacted
// structurally below: regex replacement of its serialized bytes can corrupt non-string
// credential fields and misses credentials inside JSON-escaped final messages.
const AUTHORIZATION_PATTERN = /(\b(?:proxy-)?authorization\s*:\s*)(?:bearer\s+)?[^"\\\r\n]*/gi;
const BEARER_PATTERN = /\bbearer\s+[^\s,;"\\]+/gi;
const COOKIE_PATTERN = /(\b(?:set-cookie|cookie)\s*:\s*)[^"\\\r\n]*/gi;
const JSON_COOKIE_PATTERN = /("(?:set-cookie|cookie)"\s*:\s*)"(?:\\.|[^"\\\r\n])*"/gi;
const CONNECTION_URL_PATTERN = /([a-z][a-z0-9+.-]*:\/\/[^\s/@:]+:)[^@\s/"\\]+(@)/gi;

const CREDENTIAL_KEY_PATTERN =
  "(?:[a-z][a-z0-9_]*_(?:api_key|token)|(?:access|refresh|id)?_?token)";
const ACCOUNT_KEY_PATTERN =
  "(?:e-?mail|account(?:[_ -]?id)?|org(?:anization)?(?:[_ -]?id)?|user(?:[_ -]?id)?|workspace(?:[_ -]?id)?|tenant(?:[_ -]?id)?|team(?:[_ -]?id)?)";
const ASSIGNMENT_VALUE_PATTERN = String.raw`(?:"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'|[^\s;,\r\n}"\\]+)`;
const ACCOUNT_VALUE_PATTERN = String.raw`(?:"[^"\r\n;]*"|'[^'\r\n;]*'|[^,;\r\n}"\\]+)`;

const CREDENTIAL_ASSIGNMENT_PATTERN = new RegExp(
  `(\\b${CREDENTIAL_KEY_PATTERN}\\b["']?\\s*[:=]\\s*)(${ASSIGNMENT_VALUE_PATTERN})`,
  "gi"
);
const PASSWORD_ASSIGNMENT_PATTERN = new RegExp(
  `(\\b(?:password|pwd)\\b["']?\\s*[:=]\\s*)(${ASSIGNMENT_VALUE_PATTERN})`,
  "gi"
);
const ACCOUNT_ASSIGNMENT_PATTERN = new RegExp(
  `(\\b${ACCOUNT_KEY_PATTERN}\\b["']?\\s*[:=]\\s*)(${ACCOUNT_VALUE_PATTERN})`,
  "gi"
);
const SENSITIVE_JSON_KEY_PATTERN = new RegExp(
  `^(?:${CREDENTIAL_KEY_PATTERN}|${ACCOUNT_KEY_PATTERN}|password|pwd|(?:proxy-)?authorization|(?:set-)?cookie)$`,
  "i"
);

function redactValue(value: string): string {
  if (value.startsWith("\"") && value.endsWith("\"")) {
    return `"${REDACTED}"`;
  }

  if (value.startsWith("'") && value.endsWith("'")) {
    return `'${REDACTED}'`;
  }

  return REDACTED;
}

function redactAssignment(match: string, prefix: string, value: string): string {
  void match;
  return `${prefix}${redactValue(value)}`;
}

function redactPlainText(value: string): string {
  return value
    .replace(AUTHORIZATION_PATTERN, `$1${REDACTED}`)
    .replace(BEARER_PATTERN, REDACTED)
    .replace(COOKIE_PATTERN, `$1${REDACTED}`)
    .replace(JSON_COOKIE_PATTERN, `$1"${REDACTED}"`)
    .replace(CONNECTION_URL_PATTERN, `$1${REDACTED}$2`)
    .replace(CREDENTIAL_ASSIGNMENT_PATTERN, redactAssignment)
    .replace(PASSWORD_ASSIGNMENT_PATTERN, redactAssignment)
    .replace(ACCOUNT_ASSIGNMENT_PATTERN, redactAssignment);
}

function redactJsonText(value: string): string | undefined {
  let parsed: unknown;
  try { parsed = JSON.parse(value); } catch { return undefined; }
  if (parsed === null || typeof parsed !== "object") return undefined;
  let replacements = 0;
  const redacted = JSON.stringify(parsed, (key, field: unknown) => {
    const replacement = SENSITIVE_JSON_KEY_PATTERN.test(key)
      ? REDACTED
      : typeof field === "string" ? redactSensitiveText(field) : field;
    if (replacement !== field) replacements += 1;
    return replacement;
  });
  if (replacements === 0) {
    // JSON.parse discards earlier duplicate members. Inspect every original string token
    // before preserving raw bytes, including escaped keys and discarded nested values.
    for (const match of value.matchAll(/("(?:\\.|[^"\\])*")(\s*:)?/g)) {
      const token = JSON.parse(match[1] as string) as string;
      const sensitive = match[2] !== undefined
        ? SENSITIVE_JSON_KEY_PATTERN.test(token)
        : redactSensitiveText(token) !== token;
      if (sensitive) return redacted;
    }
  }
  // Keep untouched JSON byte-for-byte, including formatting used by owned receipts.
  return replacements > 0 ? redacted : value;
}

export function redactSensitiveText(value: string): string {
  const wholeJson = redactJsonText(value);
  if (wholeJson !== undefined) return wholeJson;
  // JSONL may include a warning preamble. Preserve its line boundaries and let the adapter
  // decide whether the stream is valid; redaction must never repair malformed events.
  return value.split(/(\r?\n)/).map(line => redactJsonText(line) ?? redactPlainText(line)).join("");
}
