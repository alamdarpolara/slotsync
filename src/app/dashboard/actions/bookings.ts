"use server";

import * as bookings from "@/services/bookings";
import type {
  CancelledBooking,
  CreatedManualBooking,
  DeletedTerminalBooking,
  RescheduledBooking,
  RetriedBookingRefund,
  RetriedBookingReminder,
  UpdatedBookingNotes,
} from "@/services/bookings";
import {
  cancelBookingSchema,
  createManualBookingSchema,
  deleteTerminalBookingSchema,
  parseWith,
  rescheduleBookingSchema,
  retryBookingRefundSchema,
  retryBookingReminderSchema,
  updateBookingNotesSchema,
} from "@/validation";

import { asOwner } from "./guard";
import {
  invalid,
  ok,
  revalidateOwnerArea,
  type ActionOutcome,
} from "./outcome";

export async function cancelBooking(
  input: unknown,
): Promise<ActionOutcome<CancelledBooking>> {
  return asOwner(async () => {
    const parsed = parseWith(cancelBookingSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const cancelled = await bookings.cancelConfirmedBooking(parsed.data);

    if (!cancelled.ok) {
      return invalid(cancelled.issues);
    }

    revalidateOwnerArea();

    return ok(cancelled.data);
  });
}

export async function retryBookingRefund(
  input: unknown,
): Promise<ActionOutcome<RetriedBookingRefund>> {
  return asOwner(async () => {
    const parsed = parseWith(retryBookingRefundSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const retried = await bookings.retryRefundForBooking(parsed.data);

    if (!retried.ok) {
      return invalid(retried.issues);
    }

    revalidateOwnerArea();

    return ok(retried.data);
  });
}

export async function retryBookingReminder(
  input: unknown,
): Promise<ActionOutcome<RetriedBookingReminder>> {
  return asOwner(async () => {
    const parsed = parseWith(retryBookingReminderSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const retried = await bookings.retryReminderForBooking(parsed.data);

    if (!retried.ok) {
      return invalid(retried.issues);
    }

    revalidateOwnerArea();

    return ok(retried.data);
  });
}
