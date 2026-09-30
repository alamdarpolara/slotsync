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
