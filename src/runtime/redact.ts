const REDACTED = "[REDACTED]";

// Provider stdout is JSONL: one event per physical line, with command output JSON-escaped
// inside string fields. Every unquoted consumption span below therefore stops at a double
// quote or backslash, so redaction can mask a secret mentioned inside a JSON string without
// consuming the string's structural closing quote or an escape sequence. Consuming to
// end-of-line here corrupted whole provider events whenever command output merely mentioned
// an authorization header or a token assignment. Real secrets do not contain quotes or
// backslashes, so the mask still covers them; structure always survives.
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

export function redactSensitiveText(value: string): string {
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
