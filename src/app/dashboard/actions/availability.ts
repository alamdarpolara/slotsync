"use server";

import * as availability from "@/services/availability";
import type {
  AddedExceptionBlock,
  RemovedExceptionBlock,
  WeeklyHoursRow,
} from "@/services/availability";
import {
  exceptionBlockSchema,
  exceptionIdSchema,
  parseWith,
  updateExceptionBlockSchema,
  updateWeeklyHoursSchema,
} from "@/validation";

import { asOwner } from "./guard";
import {
  invalid,
  ok,
  revalidateOwnerArea,
  type ActionOutcome,
} from "./outcome";

export async function updateWeeklyHours(
  input: unknown,
): Promise<ActionOutcome<WeeklyHoursRow[]>> {
  return asOwner(async () => {
    const parsed = parseWith(updateWeeklyHoursSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const week = await availability.updateWeeklyHours(parsed.data);

    if (!week.ok) {
      return invalid(week.issues);
    }

    revalidateOwnerArea();

    return ok(week.data);
  });
}

export async function addExceptionBlock(
  input: unknown,
): Promise<ActionOutcome<AddedExceptionBlock>> {
  return asOwner(async () => {
    // Only the shape is checked here: whether the date is past depends on the business timezone,
    // which the rule below reads and applies on top of this.
    const parsed = parseWith(exceptionBlockSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const block = await availability.addExceptionBlock(parsed.data);

    if (!block.ok) {
      return invalid(block.issues);
    }

    revalidateOwnerArea();

    return ok(block.data);
  });
}

export async function removeExceptionBlock(
  input: unknown,
): Promise<ActionOutcome<RemovedExceptionBlock>> {
  return asOwner(async () => {
    const parsed = parseWith(exceptionIdSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const removed = await availability.removeExceptionBlock(parsed.data);

    if (!removed.ok) {
      return invalid(removed.issues);
    }

    revalidateOwnerArea();

    return ok(removed.data);
  });
}

export async function updateExceptionBlock(
  input: unknown,
): Promise<ActionOutcome<AddedExceptionBlock>> {
  return asOwner(async () => {
    const parsed = parseWith(updateExceptionBlockSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const updated = await availability.updateExceptionBlock(parsed.data);

    if (!updated.ok) {
      return invalid(updated.issues);
    }

    revalidateOwnerArea();

    return ok(updated.data);
  });
}
