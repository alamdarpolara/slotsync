"use client";

import { useActionState, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { formatDate } from "@/lib/format";
import type {
  AddedExceptionBlock,
  OwnerExceptionItem,
  OwnerWeekdaySchedule,
  RemovedExceptionBlock,
  UpdatedExceptionBlock,
  WeeklyHoursRow,
} from "@/services/availability";
import type { ValidationIssue } from "@/validation";

import {
  ActionOutcomeBanner,
  type OwnerActionOutcome,
  type SuccessFeedback,
} from "./action-feedback";

const WEEKDAY_NAMES: ReadonlyArray<string> = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
];

export type UpdateWeeklyHoursAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<WeeklyHoursRow[]>>;

export type AddExceptionBlockAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<AddedExceptionBlock>>;

export type UpdateExceptionBlockAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<UpdatedExceptionBlock>>;

export type RemoveExceptionBlockAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<RemovedExceptionBlock>>;

function humanizeWeeklyIssuePath(path: string): string {
  const match = /^([0-6])(?:\.weekday|\.hours(?:\.(opens|closes))?)?$/.exec(
    path,
  );

  if (!match) {
    return path;
  }

  const dayName = WEEKDAY_NAMES[Number(match[1])] ?? `Day ${match[1]}`;
  const field = match[2];

  return field ? `${dayName} ${field}` : dayName;
}

export async function runUpdateWeeklyHoursForm(
  onUpdateWeeklyHours: UpdateWeeklyHoursAction,
  _previous: OwnerActionOutcome<WeeklyHoursRow[]> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<WeeklyHoursRow[]>> {
  const entries = WEEKDAY_NAMES.map((_name, weekday) => {
    const isOpen = formData.get(`weekday_${weekday}_open`) !== null;
    const opens = String(formData.get(`weekday_${weekday}_opens`) ?? "").trim();
    const closes = String(
      formData.get(`weekday_${weekday}_closes`) ?? "",
    ).trim();

    return {
      weekday,
      hours: isOpen ? { opens, closes } : null,
    };
  });

  const outcome = await onUpdateWeeklyHours(entries);

  if (outcome.status !== "invalid") {
    return outcome;
  }

  return {
    status: "invalid",
    issues: outcome.issues.map((issue) => ({
      ...issue,
      path: humanizeWeeklyIssuePath(issue.path),
    })),
  };
}

export async function runAddExceptionBlockForm(
  onAddExceptionBlock: AddExceptionBlockAction,
  _previous: OwnerActionOutcome<AddedExceptionBlock> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<AddedExceptionBlock>> {
  const date = String(formData.get("date") ?? "").trim();
  const mode = String(formData.get("mode") ?? "hours");
  const startsAt = String(formData.get("startsAt") ?? "").trim();
  const endsAt = String(formData.get("endsAt") ?? "").trim();

  if (mode === "closed") {
    return onAddExceptionBlock({ date });
  }

  if (startsAt.length === 0 && endsAt.length === 0) {
    return onAddExceptionBlock({ date, startsAt: "", endsAt: "" });
  }

  return onAddExceptionBlock({
    date,
    ...(startsAt.length > 0 ? { startsAt } : {}),
    ...(endsAt.length > 0 ? { endsAt } : {}),
  });
}

export async function runUpdateExceptionBlockForm(
  onUpdateExceptionBlock: UpdateExceptionBlockAction,
  _previous: OwnerActionOutcome<UpdatedExceptionBlock> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<UpdatedExceptionBlock>> {
  const id = String(formData.get("exceptionId") ?? "").trim();
  const date = String(formData.get("date") ?? "").trim();
  const mode = String(formData.get("mode") ?? "hours");
  const startsAt = String(formData.get("startsAt") ?? "").trim();
  const endsAt = String(formData.get("endsAt") ?? "").trim();

  if (mode === "closed") {
    return onUpdateExceptionBlock({ id, date });
  }

  return onUpdateExceptionBlock({
    id,
    date,
    startsAt,
    endsAt,
  });
}
