import {
  OWNER_BOOKINGS_DEFAULT_RANGE_DAYS,
  OWNER_BOOKINGS_PAGE_SIZE,
} from "@/config/booking";
import { getDb } from "@/db";
import { DbConflictError } from "@/db/errors";
import {
  beginBookingCancelAttempt,
  beginHoldInsert,
  countOwnerBookings,
  deleteUnpaidExpiredBooking,
  expireStaleHolds,
  getBookingStatus,
  getOwnerBookingDetailRow,
  insertConfirmedOwnerBooking,
  listBlockingBookings,
  listOwnerBookingsForExport,
  listOwnerBookingsPage,
  listOwnerWindowAnalyticsRows,
  lockBookingStatus,
  markConfirmedBookingCancelled,
  purgeUnpaidExpiredBookings,
  readWidestBufferMinutes,
  summarizeOwnerPaymentsOverview,
  takeHoldLocks,
  undoBookingCancelAttempt,
  undoHoldInsert,
  updateBookingInternalNotes,
  updateConfirmedBookingWindow,
  type BookingStatus,
  type CapturedRevenueByCurrency,
  type OwnerBookingListRow,
  type OwnerWindowAnalyticsRow,
  type PaymentProvider,
  type PaymentStatus,
} from "@/db/queries/bookings";
import {
  findRefundTargetByBooking,
  lockLivePaymentForBooking,
  markPaymentRefundRequired,
} from "@/db/queries/refunds";
import {
  deleteUnsentRemindersForBooking,
  findReminderById,
  listRemindersForBooking,
  resetFailedReminderForRetry,
  scheduleBookingReminders,
  type ReminderRow,
  type ReminderType,
} from "@/db/queries/reminders";
import { getService, listServices } from "@/db/queries/services";
import { addDays, weekdayOf } from "@/lib/dates";
import { formatPrice, formatStoredPrice } from "@/lib/format";
import { formatIcsCalendar, type IcsEventInput } from "@/lib/ics";
import { rangesOverlap, shiftByMinutes } from "@/lib/ranges";
import {
  bookingIdSchema,
  cancelBookingSchema,
  createManualBookingSchema,
  customerDetailsSchema,
  deleteTerminalBookingSchema,
  issue,
  parseWith,
  readOwnerBookingsQuery,
  rejected,
  rescheduleBookingSchema,
  retryBookingRefundSchema,
  retryBookingReminderSchema,
  success,
  toIssues,
  updateBookingNotesSchema,
  type ValidationIssue,
  type ValidationResult,
} from "@/validation";

import { readBusinessContext } from "./business";
import { holdLockKeys } from "./hold";
import {
  refundPayment,
  type RefundOptions,
  type RefundOutcome,
} from "./payments/refunds";
import {
  dispatchReminder,
  type ReminderDispatchOptions,
} from "./reminders/dispatch";
import { fitsSlotGrid } from "./slots";
import {
  localToUtc,
  startOfLocalDay,
  todayIn,
  utcToLocal,
  zoneLabelFor,
} from "./time";

export type BookingRefundResult = RefundOutcome | { status: "not_applicable" };

export type CancelledBooking = {
  bookingId: string;
  bookingStatus: "cancelled";
  alreadyCancelled: boolean;
  refund: BookingRefundResult;
};

export type RetriedBookingRefund = {
  bookingId: string;
  refund: RefundOutcome;
};

export type OwnerBookingReminderStatus = "sent" | "failed" | "pending";

export type OwnerBookingReminderDetail = {
  id: string;
  channel: ReminderType;
  status: OwnerBookingReminderStatus;
  scheduledAt: Date;
  localScheduledAt: { date: string; time: string };
  sentAt: Date | null;
  localSentAt: { date: string; time: string } | null;
  attempts: number;
  providerMessageId: string | null;
  failureCode: string | null;
  canRetry: boolean;
};

export type RetriedBookingReminder = {
  bookingId: string;
  reminderId: string;
  channel: ReminderType;
  outcome: "sent" | "queued_for_retry";
  providerMessageId: string | null;
};

type CancelDecision =
  | { kind: "rejected"; issue: ValidationIssue }
  | {
      kind: "cancelled";
      alreadyCancelled: boolean;
      paymentIdToRefund: string | null;
    };

type RetryDecision =
  | { kind: "rejected"; issue: ValidationIssue }
  | { kind: "eligible"; paymentId: string };

const NOT_FOUND_CODE = "not_found";
const NOT_FOUND_MESSAGE = "No booking has that identifier";

