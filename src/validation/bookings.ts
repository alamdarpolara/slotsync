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

export type UpdateBookingNotesInput = z.infer<typeof updateBookingNotesSchema>;

export const deleteTerminalBookingSchema = z.object({
  bookingId: bookingIdSchema,
});

export type DeleteTerminalBookingInput = z.infer<
  typeof deleteTerminalBookingSchema
>;

const MAX_OWNER_BOOKINGS_PAGE = 10_000;
const ALLOWED_OWNER_BOOKINGS_QUERY_KEYS = new Set([
  "from",
  "to",
  "status",
  "page",
]);

const pageNumberSchema = z.union([
  z
    .number({ error: "Must be a positive whole page number" })
    .int({ error: "Must be a positive whole page number" })
    .min(1, { error: "Must be page 1 or higher" })
    .max(MAX_OWNER_BOOKINGS_PAGE, {
      error: `Must not exceed page ${MAX_OWNER_BOOKINGS_PAGE}`,
    }),
  z
    .string({ error: "Must be a positive whole page number" })
    .regex(/^[1-9]\d*$/, { error: "Must be page 1 or higher" })
    .transform((raw) => Number(raw))
    .refine((value) => value <= MAX_OWNER_BOOKINGS_PAGE, {
      error: `Must not exceed page ${MAX_OWNER_BOOKINGS_PAGE}`,
    }),
]);

// Empty strings from an HTML GET filter form (<option value=""> or blank <input type="date">) mean
// "unfiltered / use default", while unknown keys (such as PII query params) are refused outright.
const emptyToUndefined = <T extends z.ZodTypeAny>(schema: T) =>
  z.preprocess(
    (value) => (value === "" ? undefined : value),
    schema.optional(),
  );

export const ownerBookingsQuerySchema = z
  .strictObject({
    from: emptyToUndefined(localDateSchema),
    to: emptyToUndefined(localDateSchema),
    status: emptyToUndefined(bookingStatusSchema),
    page: emptyToUndefined(pageNumberSchema),
  })
  .superRefine((query, context) => {
    if (
      query.from !== undefined &&
      query.to !== undefined &&
      query.to < query.from
    ) {
      context.addIssue({
        code: "custom",
        path: ["to"],
        message: "Must not end before it starts",
      });
    }
  });

export type OwnerBookingsQuery = {
  from?: string;
  to?: string;
  status?: BookingStatusInput;
  page: number;
};

export type OwnerBookingsQueryRead =
  | { status: "usable"; query: OwnerBookingsQuery }
  | { status: "invalid"; issues: ValidationIssue[] };

export function readOwnerBookingsQuery(
  input: unknown = {},
): OwnerBookingsQueryRead {
  if (typeof input !== "object" || input === null || Array.isArray(input)) {
    return {
      status: "invalid",
      issues: [
        issue("", "invalid_query", "Filter parameters must be a key-value map"),
      ],
    };
  }

  for (const key of Object.keys(input)) {
    if (!ALLOWED_OWNER_BOOKINGS_QUERY_KEYS.has(key)) {
      return {
        status: "invalid",
        issues: [
          issue(
            "",
            "unknown_parameter",
            "Unrecognised filter parameter; only from, to, status, and page are accepted",
          ),
        ],
      };
    }
  }

  const parsed = parseWith(ownerBookingsQuerySchema, input);

  if (!parsed.ok) {
    return { status: "invalid", issues: parsed.issues };
  }

  return {
    status: "usable",
    query: {
      from: parsed.data.from,
      to: parsed.data.to,
      status: parsed.data.status,
      page: parsed.data.page ?? 1,
    },
  };
}
