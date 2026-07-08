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

export function toIssues(error: z.ZodError): ValidationIssue[] {
  return error.issues.map((issue: z.core.$ZodIssue) => ({
    path: formatPath(issue.path),
    code: issue.code,
    message: issue.message,
  }));
}

export function failure(error: z.ZodError): {
  ok: false;
  issues: ValidationIssue[];
} {
  return { ok: false, issues: toIssues(error) };
}

// A rule no schema can express, such as a row that vanished or a timezone that was never set,
// reports the same shape so a caller never has to throw instead.
export function issue(
  path: string,
  code: string,
  message: string,
): ValidationIssue {
  return { path, code, message };
}

export function rejected(...issues: ValidationIssue[]): {
  ok: false;
  issues: ValidationIssue[];
} {
  return { ok: false, issues };
}

export function success<T>(data: T): { ok: true; data: T } {
  return { ok: true, data };
}

// Issues as one line for a log, which is the only place a refused input is described in words. Here
// rather than in each caller because two public actions refuse forms the same way and a second copy of
// the formatting is a second way for the two logs to disagree about what they name. A path is a dotted
// string and can be empty — the body itself failed — so it is named rather than left as a gap.
export function describeIssues(issues: readonly ValidationIssue[]): string {
  return issues
    .map((issue) => `${issue.path || "(body)"} ${issue.code}`)
    .join(", ");
}

// The one entry point callers use: parse, and hand back either the data or the field issues.
export function parseWith<T>(
  schema: z.ZodType<T>,
  input: unknown,
): ValidationResult<T> {
  const parsed = schema.safeParse(input);

  return parsed.success ? success(parsed.data) : failure(parsed.error);
}
