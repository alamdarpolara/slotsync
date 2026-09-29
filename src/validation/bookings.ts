import * as z from "zod";

import { localDateSchema } from "./availability";
import { issue, parseWith, type ValidationIssue } from "./result";
import { serviceIdSchema } from "./services";

export const BOOKING_STATUSES = [
  "pending",
  "confirmed",
  "expired",
  "cancelled",
] as const;

export const bookingStatusSchema = z.enum(BOOKING_STATUSES, {
  error: "Must be pending, confirmed, expired, or cancelled",
});

export type BookingStatusInput = z.infer<typeof bookingStatusSchema>;

export const bookingIdSchema = z.uuid({
  error: "Must be the identifier of an existing booking",
});

export type BookingIdInput = z.infer<typeof bookingIdSchema>;

export const cancelBookingSchema = z.object({
  bookingId: bookingIdSchema,
});

export type CancelBookingInput = z.infer<typeof cancelBookingSchema>;

export const retryBookingRefundSchema = z.object({
  bookingId: bookingIdSchema,
});

export type RetryBookingRefundInput = z.infer<typeof retryBookingRefundSchema>;

export const reminderIdSchema = z.uuid({
  error: "Must be the identifier of an existing reminder",
});

export const retryBookingReminderSchema = z.object({
  bookingId: bookingIdSchema,
  reminderId: reminderIdSchema,
});

export type RetryBookingReminderInput = z.infer<
  typeof retryBookingReminderSchema
>;

const BOOKING_WALL_TIME_PATTERN = /^([01]\d|2[0-3]):[0-5]\d$/;

export const bookingWallTimeSchema = z
  .string({ error: "Must be a 24-hour time, HH:MM" })
  .regex(BOOKING_WALL_TIME_PATTERN, "Must be a 24-hour time, HH:MM");

export const bookingInternalNotesSchema = z
  .string({ error: "Notes must be text" })
  .trim()
  .max(1_000, "Must be 1,000 characters or fewer");

export const createManualBookingSchema = z.object({
  serviceId: serviceIdSchema,
  date: localDateSchema,
  time: bookingWallTimeSchema,
  customerName: z.string({ error: "Enter the customer's name" }),
  customerEmail: z.string({ error: "Enter an email address" }),
  customerPhone: z.string({ error: "Enter a phone number" }),
  internalNotes: bookingInternalNotesSchema.optional(),
});

export type CreateManualBookingInput = z.infer<
  typeof createManualBookingSchema
>;

export const rescheduleBookingSchema = z.object({
  bookingId: bookingIdSchema,
  date: localDateSchema,
  time: bookingWallTimeSchema,
});

export type RescheduleBookingInput = z.infer<typeof rescheduleBookingSchema>;

export const updateBookingNotesSchema = z.object({
  bookingId: bookingIdSchema,
  internalNotes: bookingInternalNotesSchema,
});
