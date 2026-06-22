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
