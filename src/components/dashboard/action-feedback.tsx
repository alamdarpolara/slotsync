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
