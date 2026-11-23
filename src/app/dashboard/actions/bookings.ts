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

export async function createManualBooking(
  input: unknown,
): Promise<ActionOutcome<CreatedManualBooking>> {
  return asOwner(async () => {
    const parsed = parseWith(createManualBookingSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const created = await bookings.createOwnerManualBooking(parsed.data);

    if (!created.ok) {
      return invalid(created.issues);
    }

    revalidateOwnerArea();

    return ok(created.data);
  });
}

export async function rescheduleBooking(
  input: unknown,
): Promise<ActionOutcome<RescheduledBooking>> {
  return asOwner(async () => {
    const parsed = parseWith(rescheduleBookingSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const updated = await bookings.rescheduleOwnerBooking(parsed.data);

    if (!updated.ok) {
      return invalid(updated.issues);
    }

    revalidateOwnerArea();

    return ok(updated.data);
  });
}

export async function saveBookingNotes(
  input: unknown,
): Promise<ActionOutcome<UpdatedBookingNotes>> {
  return asOwner(async () => {
    const parsed = parseWith(updateBookingNotesSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const saved = await bookings.saveOwnerBookingNotes(parsed.data);

    if (!saved.ok) {
      return invalid(saved.issues);
    }

    revalidateOwnerArea();

    return ok(saved.data);
  });
}

export async function deleteTerminalBooking(
  input: unknown,
): Promise<ActionOutcome<DeletedTerminalBooking>> {
  return asOwner(async () => {
    const parsed = parseWith(deleteTerminalBookingSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const deleted = await bookings.deleteExpiredBooking(parsed.data);

    if (!deleted.ok) {
      return invalid(deleted.issues);
    }

    revalidateOwnerArea();

    return ok(deleted.data);
  });
}

export async function purgeExpiredBookings(): Promise<
  ActionOutcome<{ purgedCount: number }>
> {
  return asOwner(async () => {
    const summary = await bookings.purgeExpiredUnpaidBookings();
    revalidateOwnerArea();
    return ok(summary);
  });
}
