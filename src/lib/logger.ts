export type LogLevel = "info" | "warn" | "error";

export type StructuredLogRecord = {
  level: LogLevel;
  event: string;
  timestamp: string;
  message?: string;
  [key: string]: unknown;
};

export type LoggerSink = (level: LogLevel, line: string) => void;

export type Logger = {
  info(event: string, fields?: Record<string, unknown>): void;
  warn(event: string, fields?: Record<string, unknown>): void;
  error(event: string, fields?: Record<string, unknown>): void;
};

export const REDACTED_VALUE = "[REDACTED]";
export const REDACTED_EMAIL_VALUE = "[REDACTED_EMAIL]";
export const REDACTED_PHONE_VALUE = "[REDACTED_PHONE]";

const MAX_LOG_STRING_LENGTH = 512;
const MAX_SANITIZE_DEPTH = 4;

const SENSITIVE_KEY_PATTERN =
  /^(?:customer_?(?:name|email|phone)|name|email|phone|recipient|to|raw_?body|body|payload|.*signature|authorization|cookie|set[-_]?cookie|token|secret|password|api[-_]?key|access[-_]?token|forwarded|x[-_]?forwarded[-_]?for|x[-_]?real[-_]?ip|ip|client_?ip|address)$/i;

const CREDENTIAL_URL_PATTERN = /:\/\/[^@/\s]+@/g;

const SECRET_TOKEN_PATTERN =
  /\b(?:(?:sk|pk|rk|rzp)_(?:live|test)_[A-Za-z0-9_]+|whsec_[A-Za-z0-9_]+|re_[A-Za-z0-9_]{8,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})\b/g;

const BEARER_TOKEN_PATTERN = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;

const EMAIL_VALUE_PATTERN = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;

// Matches E.164 (+<7..15 digits>) and bare 10..15-digit phone numbers without touching UUID hex segments or ms durations.
const PHONE_VALUE_PATTERN =
  /(?<![0-9A-Za-z-])(?:\+\d{7,15}|\d{10,15})(?![0-9A-Za-z-])/g;

export function scrubLogText(input: string): string {
  const singleLine = input.replace(/[\r\n\x00-\x1f\x7f]+/g, " ").trim();
  const bounded =
    singleLine.length > MAX_LOG_STRING_LENGTH
      ? `${singleLine.slice(0, MAX_LOG_STRING_LENGTH)}...[truncated]`
      : singleLine;

  return bounded
    .replace(CREDENTIAL_URL_PATTERN, "://<redacted>@")
    .replace(SECRET_TOKEN_PATTERN, REDACTED_VALUE)
    .replace(BEARER_TOKEN_PATTERN, `Bearer ${REDACTED_VALUE}`)
    .replace(EMAIL_VALUE_PATTERN, REDACTED_EMAIL_VALUE)
    .replace(PHONE_VALUE_PATTERN, REDACTED_PHONE_VALUE);
}

function sanitizeValue(value: unknown, depth: number): unknown {
  if (value === null || value === undefined) {
    return value;
  }
  if (typeof value === "boolean" || typeof value === "number") {
    return Number.isFinite(value) || typeof value === "boolean" ? value : null;
  }
  if (typeof value === "string") {
    return scrubLogText(value);
  }
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : value.toISOString();
  }
  if (value instanceof Error) {
    return { errorName: scrubLogText(value.name || "Error") };
  }
  if (depth >= MAX_SANITIZE_DEPTH) {
    return "[TRUNCATED_DEPTH]";
  }
  if (Array.isArray(value)) {
    return value.map((entry) => sanitizeValue(entry, depth + 1));
  }
  if (typeof value === "object") {
    return sanitizeObject(value as Record<string, unknown>, depth + 1);
  }
  return scrubLogText(String(value));
}

function sanitizeObject(
  fields: Record<string, unknown>,
  depth: number,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(fields)) {
    if (raw === undefined) continue;
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = REDACTED_VALUE;
      continue;
    }
    out[key] = sanitizeValue(raw, depth);
  }
  return out;
}

export function sanitizeLogFields(
  fields: Record<string, unknown>,
): Record<string, unknown> {
  return sanitizeObject(fields, 0);
}

export function formatStructuredLog(
  level: LogLevel,
  event: string,
  fields: Record<string, unknown> = {},
  now: Date = new Date(),
): string {
  const sanitized = sanitizeLogFields(fields);
  const record: StructuredLogRecord = {
    level,
    event: scrubLogText(event),
    timestamp: now.toISOString(),
    ...sanitized,
  };
  return JSON.stringify(record);
}

function defaultConsoleSink(level: LogLevel, line: string): void {
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}

export function createLogger(
  options: {
    sink?: LoggerSink;
    now?: () => Date;
  } = {},
): Logger {
  const sink = options.sink ?? defaultConsoleSink;
  const clock = options.now ?? (() => new Date());

  return {
    info(event, fields = {}) {
      sink("info", formatStructuredLog("info", event, fields, clock()));
    },
    warn(event, fields = {}) {
      sink("warn", formatStructuredLog("warn", event, fields, clock()));
    },
    error(event, fields = {}) {
      sink("error", formatStructuredLog("error", event, fields, clock()));
    },
  };
}

export const logger: Logger = createLogger();
