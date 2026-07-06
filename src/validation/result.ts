import * as z from "zod";

// Failures are returned, never thrown, so bad input cannot reach the client as a 500.
export type ValidationIssue = {
  path: string;
  code: string;
  message: string;
};

export type ValidationResult<T> =
  { ok: true; data: T } | { ok: false; issues: ValidationIssue[] };

// Keys, array indices and symbols all flatten to one dotted string: entries.2.weekday, 1.weekday.
function formatPath(path: readonly PropertyKey[]): string {
  return path.map((part) => String(part)).join(".");
}
