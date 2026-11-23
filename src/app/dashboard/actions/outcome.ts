import { revalidatePath } from "next/cache";

import type { ValidationIssue } from "@/validation";

// Four outcomes: ok, validation refusal, non-owner denial (checked before input or rate limits),
// and rate-limit refusal for authenticated owner bursts.
export type ActionOutcome<T> =
  | { status: "ok"; data: T }
  | { status: "invalid"; issues: ValidationIssue[] }
  | { status: "denied" }
  | { status: "limited"; retryAfterMs: number };

export const OWNER_AREA_PATH = "/dashboard";

export function ok<T>(data: T): ActionOutcome<T> {
  return { status: "ok", data };
}

export function invalid<T>(issues: ValidationIssue[]): ActionOutcome<T> {
  return { status: "invalid", issues };
}

export function denied<T>(): ActionOutcome<T> {
  return { status: "denied" };
}

export function limited<T>(retryAfterMs: number): ActionOutcome<T> {
  return { status: "limited", retryAfterMs };
}

// One place to name the affected paths. The owner area is the only path that needs revalidating:
// the public booking page reads the same rows, but nothing in this codebase caches a query result —
// no unstable_cache, no cacheTag, no cacheLife — so /book is streamed from the database per request
// and an owner's change is in the next read of it without being named here.
export function revalidateOwnerArea(): void {
  revalidatePath(OWNER_AREA_PATH, "layout");
}
