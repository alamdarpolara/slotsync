"use client";

import { useEffect, useRef } from "react";
import { toast } from "sonner";

import type { ValidationIssue } from "@/validation";

export type OwnerActionOutcome<T> =
  | { status: "ok"; data: T }
  | { status: "invalid"; issues: ValidationIssue[] }
  | { status: "denied" }
  | { status: "limited"; retryAfterMs: number };

export type SuccessFeedback = {
  tone: "ok" | "warning";
  message: string;
};

export function ActionOutcomeBanner<T>({
  outcome,
  describeSuccess,
}: {
  outcome: OwnerActionOutcome<T> | null;
  describeSuccess: (data: T) => SuccessFeedback;
}) {
  const lastOutcomeRef = useRef<OwnerActionOutcome<T> | null>(null);

  useEffect(() => {
    if (outcome === null || outcome === lastOutcomeRef.current) {
      return;
    }
    lastOutcomeRef.current = outcome;

    if (outcome.status === "denied") {
      toast.error("This session does not belong to the business owner.");
      return;
    }
    if (outcome.status === "limited") {
      const seconds = Math.max(1, Math.ceil(outcome.retryAfterMs / 1000));
      toast.error(`Too many owner requests. Wait ${seconds}s before retrying.`);
      return;
    }
    if (outcome.status === "invalid") {
      const first = outcome.issues[0];
      toast.error(
        first ? first.message : "The request could not be completed.",
      );
      return;
    }

    const summary = describeSuccess(outcome.data);
    if (summary.tone === "warning") {
      toast.warning(summary.message);
    } else {
      toast.success(summary.message);
    }
  }, [outcome, describeSuccess]);

  if (outcome === null) {
    return null;
  }

  if (outcome.status === "denied") {
    return (
      <div
        role="alert"
        data-action-outcome="denied"
        className="rounded-xl border border-destructive bg-card p-3 text-sm text-destructive"
      >
        This session does not belong to the business owner.
      </div>
    );
  }

  if (outcome.status === "limited") {
    const seconds = Math.max(1, Math.ceil(outcome.retryAfterMs / 1000));

    return (
      <div
        role="alert"
        data-action-outcome="limited"
        className="rounded-xl border border-destructive bg-card p-3 text-sm text-destructive"
      >
        {`Too many owner requests. Wait ${seconds}s before trying again.`}
      </div>
    );
  }

