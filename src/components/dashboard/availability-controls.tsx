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

