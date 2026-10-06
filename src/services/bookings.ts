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

// Locks payments before bookings to match webhook reconciliation and prevent 40P01 deadlocks.
export async function cancelConfirmedBooking(
  input: unknown,
  options: RefundOptions = {},
): Promise<ValidationResult<CancelledBooking>> {
  const parsed = parseWith(cancelBookingSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  const { bookingId } = parsed.data;
  const now = options.now ?? new Date();

  const decision = await getDb().transaction(
    async (executor): Promise<CancelDecision> => {
      let payment = await lockLivePaymentForBooking(bookingId, executor);
      let booking: Awaited<ReturnType<typeof lockBookingStatus>>;

      if (payment === undefined) {
        await beginBookingCancelAttempt(executor);
        booking = await lockBookingStatus(bookingId, executor);

        if (booking !== undefined) {
          const appeared = await findRefundTargetByBooking(bookingId, executor);

          if (appeared !== undefined) {
            await undoBookingCancelAttempt(executor);
            payment = await lockLivePaymentForBooking(bookingId, executor);
            booking = await lockBookingStatus(bookingId, executor);
          }
        }
      } else {
        booking = await lockBookingStatus(bookingId, executor);
      }

      if (booking === undefined) {
        return {
          kind: "rejected",
          issue: issue("bookingId", NOT_FOUND_CODE, NOT_FOUND_MESSAGE),
        };
      }

      if (booking.status !== "confirmed" && booking.status !== "cancelled") {
        return {
          kind: "rejected",
          issue: issue(
            "bookingId",
            "booking_not_confirmed",
            "Only a confirmed booking can be cancelled",
          ),
        };
      }

      // Guard past or already-started appointments before mutating status or flagging any refund.
      if (
        booking.status === "confirmed" &&
        booking.startsAt.getTime() <= now.getTime()
      ) {
        return {
          kind: "rejected",
          issue: issue(
            "bookingId",
            "appointment_already_started",
            "This appointment has already started and cannot be cancelled",
          ),
        };
      }

      const alreadyCancelled = booking.status === "cancelled";

      if (!alreadyCancelled) {
        await markConfirmedBookingCancelled(bookingId, now, executor);
      }
      await deleteUnsentRemindersForBooking(bookingId, executor);

      if (
        payment !== undefined &&
        payment.status === "captured" &&
        !payment.refundRequired
      ) {
        await markPaymentRefundRequired(payment.id, now, executor);
      }

      const paymentIdToRefund =
        payment !== undefined &&
        (payment.status === "captured" || payment.status === "refunded")
          ? payment.id
          : null;

      return {
        kind: "cancelled",
        alreadyCancelled,
        paymentIdToRefund,
      };
    },
  );

  if (decision.kind === "rejected") {
    return rejected(decision.issue);
  }

  if (decision.paymentIdToRefund === null) {
    return success({
      bookingId,
      bookingStatus: "cancelled",
      alreadyCancelled: decision.alreadyCancelled,
      refund: { status: "not_applicable" },
    });
  }

  const refund = await refundPayment(decision.paymentIdToRefund, options);

  return success({
    bookingId,
    bookingStatus: "cancelled",
    alreadyCancelled: decision.alreadyCancelled,
    refund,
  });
}

export async function retryRefundForBooking(
  input: unknown,
  options: RefundOptions = {},
): Promise<ValidationResult<RetriedBookingRefund>> {
  const parsed = parseWith(retryBookingRefundSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  const { bookingId } = parsed.data;

  const decision = await getDb().transaction(
    async (executor): Promise<RetryDecision> => {
      const status = await getBookingStatus(bookingId, executor);

      if (status === undefined) {
        return {
          kind: "rejected",
          issue: issue("bookingId", NOT_FOUND_CODE, NOT_FOUND_MESSAGE),
        };
      }

      const payment = await findRefundTargetByBooking(bookingId, executor);

      if (payment === undefined) {
        return {
          kind: "rejected",
          issue: issue(
            "bookingId",
            "payment_not_found",
            "No refundable payment is recorded for that booking",
          ),
        };
      }

      if (
        payment.status === "refunded" ||
        (payment.status === "captured" && payment.refundRequired)
      ) {
        return { kind: "eligible", paymentId: payment.id };
      }

      return {
        kind: "rejected",
        issue: issue(
          "bookingId",
          "refund_not_required",
          "That booking does not have a pending refund",
        ),
      };
    },
  );

  if (decision.kind === "rejected") {
    return rejected(decision.issue);
  }

  const refund = await refundPayment(decision.paymentId, options);

  return success({ bookingId, refund });
}

export async function retryReminderForBooking(
  input: unknown,
  options: ReminderDispatchOptions = {},
): Promise<ValidationResult<RetriedBookingReminder>> {
  const parsed = parseWith(retryBookingReminderSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  const { bookingId, reminderId } = parsed.data;
  const now = options.now ?? new Date();

  const existing = await findReminderById(reminderId);

  if (existing === undefined || existing.bookingId !== bookingId) {
    return rejected(
      issue("reminderId", "not_found", "No reminder matches that booking"),
    );
  }

  if (existing.sentAt !== null) {
    return rejected(
      issue(
        "reminderId",
        "already_sent",
        "That reminder has already been delivered",
      ),
    );
  }

  if (existing.failedAt === null) {
    return rejected(
      issue(
        "reminderId",
        "not_failed",
        "Only permanently failed reminders need a manual retry",
      ),
    );
  }

  const reset = await resetFailedReminderForRetry(reminderId, bookingId, now);

  if (reset === undefined) {
    return rejected(
      issue(
        "reminderId",
        "not_retryable",
        "That reminder could not be reset for retry",
      ),
    );
  }

  const dispatched = await dispatchReminder(reminderId, {
    ...options,
    now,
  });

  if (dispatched.status === "sent" || dispatched.status === "already_sent") {
    return success({
      bookingId,
      reminderId,
      channel: reset.type,
      outcome: "sent",
      providerMessageId: dispatched.providerMessageId,
    });
  }

  if (dispatched.status === "retryable_failure") {
    return success({
      bookingId,
      reminderId,
      channel: reset.type,
      outcome: "queued_for_retry",
      providerMessageId: null,
    });
  }

  if (
    dispatched.status === "skipped" &&
    dispatched.reason === "channel_not_configured"
  ) {
    return rejected(
      issue(
        "reminderId",
        "channel_not_configured",
        `The ${reset.type} reminder channel is not configured in environment settings`,
      ),
    );
  }

  if (
    dispatched.status === "permanently_failed" ||
    dispatched.status === "already_failed"
  ) {
    return rejected(
      issue(
        "reminderId",
        "reminder_delivery_failed",
        `Provider rejected the ${reset.type} reminder (${dispatched.code})`,
      ),
    );
  }

  return rejected(
    issue(
      "reminderId",
      "reminder_not_eligible",
      "This appointment is no longer eligible for reminder delivery",
    ),
  );
}

export type OwnerBookingsReadOptions = {
  now?: Date;
};

export type OwnerBookingListItem = {
  id: string;
  serviceId: string;
  serviceName: string;
  durationMinutes: number;
  startsAt: Date;
  endsAt: Date;
  localDate: string;
  localStartTime: string;
  localEndTime: string;
  zoneLabel: string;
  status: BookingStatus;
  holdExpiresAt: Date | null;
  customerName: string | null;
  amountLabel: string;
  paymentProvider: PaymentProvider | null;
  paymentStatus: PaymentStatus | null;
  refundRequired: boolean;
  providerRefundId: string | null;
};

export type OwnerPaymentsOverview = {
  capturedRevenueLabel: string;
  capturedByCurrency: Array<
    CapturedRevenueByCurrency & { formattedLabel: string }
  >;
  capturedCount: number;
  pendingRefundsCount: number;
  stuckCreatedCount: number;
  refundsNeedingRetryCount: number;
};

export type OwnerBookingsRead =
  | { state: "not_configured"; issues: ValidationIssue[] }
  | {
      state: "invalid_query";
      business: { name: string; timezone: string; today: string };
      defaults: {
        from: string;
        to: string;
        status: null;
        page: 1;
      };
      issues: ValidationIssue[];
    }
  | {
      state: "ready";
      business: {
        name: string;
        timezone: string;
        zoneLabel: string;
        today: string;
      };
      filter: {
        from: string;
        to: string;
        status: BookingStatus | null;
        page: number;
        pageSize: number;
      };
      paymentsOverview: OwnerPaymentsOverview;
      analytics: OwnerAnalyticsSummary;
      totalCount: number;
      totalPages: number;
      items: OwnerBookingListItem[];
    };

export type OwnerDailyAnalyticsPoint = {
  date: string;
  shortLabel: string;
  confirmedCount: number;
  pendingCount: number;
  cancelledCount: number;
  expiredCount: number;
  settledMinorUnits: number;
  settledLabel: string;
};

export type OwnerServiceAnalyticsItem = {
  serviceId: string;
  serviceName: string;
  confirmedCount: number;
  totalCount: number;
  settledMinorUnits: number;
  settledLabel: string;
};

export type OwnerPeakHourBand = {
  id: string;
  label: string;
  countsByWeekday: readonly [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];
};

export type OwnerAnalyticsSummary = {
  primaryCurrency: string;
  dailySeries: OwnerDailyAnalyticsPoint[];
  statusBreakdown: {
    confirmedCount: number;
    pendingCount: number;
    cancelledCount: number;
    expiredCount: number;
    totalWindowCount: number;
    conversionRatePct: number;
  };
  topServices: OwnerServiceAnalyticsItem[];
  peakHeatmap: {
    weekdayLabels: readonly string[];
    bands: OwnerPeakHourBand[];
    maxCellCount: number;
  };
};

export type OwnerBookingPaymentDetail = {
  id: string;
  provider: PaymentProvider;
  status: PaymentStatus;
  orderId: string | null;
  paymentReferenceId: string | null;
  providerRefundId: string | null;
  amount: number;
  currency: string;
  amountLabel: string;
  refundRequired: boolean;
  refundAttempt: number;
};

export type OwnerBookingDetail = {
  id: string;
  serviceId: string;
  serviceName: string;
  durationMinutes: number;
  bufferMinutes: number;
  startsAt: Date;
  endsAt: Date;
  localDate: string;
  localStartTime: string;
  localEndTime: string;
  zoneLabel: string;
  status: BookingStatus;
  hasStarted: boolean;
  holdExpiresAt: Date | null;
  localHoldExpiresAt: { date: string; time: string } | null;
  createdAt: Date;
  updatedAt: Date;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  internalNotes: string | null;
  amountLabel: string;
  payment: OwnerBookingPaymentDetail | null;
  reminders: OwnerBookingReminderDetail[];
  canCancel: boolean;
  canReschedule: boolean;
  canDelete: boolean;
  canRetryRefund: boolean;
};

export type OwnerBookingDetailRead =
  | { state: "not_found" }
  | { state: "not_configured"; issues: ValidationIssue[] }
  | {
      state: "ready";
      business: { name: string; timezone: string; today: string };
      booking: OwnerBookingDetail;
    };

function amountLabelFor(minorUnits: number, currency: string): string {
  return (
    formatPrice(minorUnits, currency) ?? formatStoredPrice(minorUnits, currency)
  );
}

function projectPaymentsOverview(
  raw: Awaited<ReturnType<typeof summarizeOwnerPaymentsOverview>>,
  fallbackCurrency = "USD",
): OwnerPaymentsOverview {
  const capturedByCurrency = raw.capturedByCurrency.map((entry) => ({
    ...entry,
    formattedLabel: amountLabelFor(entry.totalMinorUnits, entry.currency),
  }));

  const capturedRevenueLabel =
    capturedByCurrency.length === 0
      ? amountLabelFor(0, fallbackCurrency)
      : capturedByCurrency.map((entry) => entry.formattedLabel).join(" · ");

  return {
    capturedRevenueLabel,
    capturedByCurrency,
    capturedCount: raw.capturedCount,
    pendingRefundsCount: raw.pendingRefundsCount,
    stuckCreatedCount: raw.stuckCreatedCount,
    refundsNeedingRetryCount: raw.refundsNeedingRetryCount,
  };
}

export function resolveDateRange(
  today: string,
  from?: string,
  to?: string,
): { from: string; to: string } {
  if (from !== undefined && to !== undefined) {
    return { from, to };
  }

  if (from !== undefined) {
    return { from, to: addDays(from, OWNER_BOOKINGS_DEFAULT_RANGE_DAYS) };
  }

  if (to !== undefined) {
    return { from: addDays(to, -OWNER_BOOKINGS_DEFAULT_RANGE_DAYS), to };
  }

  return {
    from: addDays(today, -OWNER_BOOKINGS_DEFAULT_RANGE_DAYS),
    to: addDays(today, OWNER_BOOKINGS_DEFAULT_RANGE_DAYS),
  };
}

const ANALYTICS_WEEKDAY_LABELS = [
  "Sun",
  "Mon",
  "Tue",
  "Wed",
  "Thu",
  "Fri",
  "Sat",
] as const;

const ANALYTICS_HOUR_BANDS = [
  { id: "early", label: "00–08", startHour: 0, endHour: 8 },
  { id: "morning", label: "08–11", startHour: 8, endHour: 11 },
  { id: "midday", label: "11–14", startHour: 11, endHour: 14 },
  { id: "afternoon", label: "14–17", startHour: 14, endHour: 17 },
  { id: "evening", label: "17–20", startHour: 17, endHour: 20 },
  { id: "night", label: "20–24", startHour: 20, endHour: 24 },
] as const;

const MAX_DAILY_ANALYTICS_POINTS = 62;

function shortMonthDayLabel(date: string): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${date}T12:00:00Z`));
}

function buildOwnerAnalyticsSummary(options: {
  rows: readonly OwnerWindowAnalyticsRow[];
  timezone: string;
  from: string;
  to: string;
  primaryCurrency: string;
}): OwnerAnalyticsSummary {
  const { rows, timezone, from, to, primaryCurrency } = options;
  const normalizedPrimary = primaryCurrency.trim().toUpperCase() || "USD";

  const dayMap = new Map<
    string,
    {
      confirmedCount: number;
      pendingCount: number;
      cancelledCount: number;
      expiredCount: number;
      settledMinorUnits: number;
    }
  >();

  let cursor = from;
  let guard = 0;
  while (cursor <= to && guard < MAX_DAILY_ANALYTICS_POINTS) {
    dayMap.set(cursor, {
      confirmedCount: 0,
      pendingCount: 0,
      cancelledCount: 0,
      expiredCount: 0,
      settledMinorUnits: 0,
    });
    cursor = addDays(cursor, 1);
    guard += 1;
  }

  let confirmedCount = 0;
  let pendingCount = 0;
  let cancelledCount = 0;
  let expiredCount = 0;

  const serviceMap = new Map<
    string,
    {
      serviceId: string;
      serviceName: string;
      confirmedCount: number;
      totalCount: number;
      settledMinorUnits: number;
    }
  >();

  const bandCounts: Array<
    [number, number, number, number, number, number, number]
  > = ANALYTICS_HOUR_BANDS.map(() => [0, 0, 0, 0, 0, 0, 0]);

  for (const row of rows) {
    const local = utcToLocal(timezone, row.startsAt);
    const settled =
      row.settledAmount > 0 &&
      (row.settledCurrency === null ||
        row.settledCurrency.trim().toUpperCase() === normalizedPrimary)
        ? Number(row.settledAmount)
        : 0;

    if (row.status === "confirmed") confirmedCount += 1;
    else if (row.status === "pending") pendingCount += 1;
    else if (row.status === "cancelled") cancelledCount += 1;
    else if (row.status === "expired") expiredCount += 1;

    let dayBucket = dayMap.get(local.date);
    if (!dayBucket && dayMap.size < MAX_DAILY_ANALYTICS_POINTS) {
      dayBucket = {
        confirmedCount: 0,
        pendingCount: 0,
        cancelledCount: 0,
        expiredCount: 0,
        settledMinorUnits: 0,
      };
      dayMap.set(local.date, dayBucket);
    }
    if (dayBucket) {
      if (row.status === "confirmed") dayBucket.confirmedCount += 1;
      else if (row.status === "pending") dayBucket.pendingCount += 1;
      else if (row.status === "cancelled") dayBucket.cancelledCount += 1;
      else if (row.status === "expired") dayBucket.expiredCount += 1;
      dayBucket.settledMinorUnits += settled;
    }

    const existingSvc = serviceMap.get(row.serviceId) ?? {
      serviceId: row.serviceId,
      serviceName: row.serviceName,
      confirmedCount: 0,
      totalCount: 0,
      settledMinorUnits: 0,
    };
    existingSvc.totalCount += 1;
    if (row.status === "confirmed") {
      existingSvc.confirmedCount += 1;
    }
    existingSvc.settledMinorUnits += settled;
    serviceMap.set(row.serviceId, existingSvc);

    if (row.status === "confirmed" || row.status === "pending") {
      const weekday = weekdayOf(local.date);
      const hour = Number(local.time.split(":")[0]);
      const bandIdx = ANALYTICS_HOUR_BANDS.findIndex(
        (band) => hour >= band.startHour && hour < band.endHour,
      );
      if (bandIdx >= 0 && weekday >= 0 && weekday <= 6) {
        bandCounts[bandIdx]![weekday]! += 1;
      }
    }
  }

  const dailySeries: OwnerDailyAnalyticsPoint[] = [...dayMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, bucket]) => ({
      date,
      shortLabel: shortMonthDayLabel(date),
      confirmedCount: bucket.confirmedCount,
      pendingCount: bucket.pendingCount,
      cancelledCount: bucket.cancelledCount,
      expiredCount: bucket.expiredCount,
      settledMinorUnits: bucket.settledMinorUnits,
      settledLabel: amountLabelFor(bucket.settledMinorUnits, normalizedPrimary),
    }));

  const topServices: OwnerServiceAnalyticsItem[] = [...serviceMap.values()]
    .sort(
      (a, b) =>
        b.confirmedCount - a.confirmedCount ||
        b.settledMinorUnits - a.settledMinorUnits ||
        a.serviceName.localeCompare(b.serviceName),
    )
    .slice(0, 6)
    .map((svc) => ({
      ...svc,
      settledLabel: amountLabelFor(svc.settledMinorUnits, normalizedPrimary),
    }));

  let maxCellCount = 0;
  const bands: OwnerPeakHourBand[] = ANALYTICS_HOUR_BANDS.map((band, idx) => {
    const rowCounts = bandCounts[idx]!;
    for (const c of rowCounts) {
      if (c > maxCellCount) maxCellCount = c;
    }
    return {
      id: band.id,
      label: band.label,
      countsByWeekday: rowCounts,
    };
  });

  const totalWindowCount =
    confirmedCount + pendingCount + cancelledCount + expiredCount;
  const conversionRatePct =
    totalWindowCount === 0
      ? 0
      : Math.round((confirmedCount / totalWindowCount) * 100);

  return {
    primaryCurrency: normalizedPrimary,
    dailySeries,
    statusBreakdown: {
      confirmedCount,
      pendingCount,
      cancelledCount,
      expiredCount,
      totalWindowCount,
      conversionRatePct,
    },
    topServices,
    peakHeatmap: {
      weekdayLabels: ANALYTICS_WEEKDAY_LABELS,
      bands,
      maxCellCount,
    },
  };
}

export async function readOwnerBookings(
  rawQuery: unknown = {},
  options: OwnerBookingsReadOptions = {},
): Promise<OwnerBookingsRead> {
  const now = options.now ?? new Date();
  const context = await readBusinessContext();

  if (!context.ok) {
    return { state: "not_configured", issues: context.issues };
  }

  const { businessName, timezone } = context.settings;
  const today = todayIn(timezone, now);
  const parsedQuery = readOwnerBookingsQuery(rawQuery);

  if (parsedQuery.status === "invalid") {
    return {
      state: "invalid_query",
      business: { name: businessName, timezone, today },
      defaults: {
        from: addDays(today, -OWNER_BOOKINGS_DEFAULT_RANGE_DAYS),
        to: addDays(today, OWNER_BOOKINGS_DEFAULT_RANGE_DAYS),
        status: null,
        page: 1,
      },
      issues: parsedQuery.issues,
    };
  }

  await expireStaleHolds(now);

  const { from, to } = resolveDateRange(
    today,
    parsedQuery.query.from,
    parsedQuery.query.to,
  );
  const status = parsedQuery.query.status;
  const page = parsedQuery.query.page;
  const startsAtFrom = startOfLocalDay(timezone, from);
  const startsAtBefore = startOfLocalDay(timezone, addDays(to, 1));
  const offset = (page - 1) * OWNER_BOOKINGS_PAGE_SIZE;

  const [
    rows,
    totalCount,
    rawOverview,
    catalogueServices,
    windowAnalyticsRows,
  ] = await Promise.all([
    listOwnerBookingsPage({
      startsAtFrom,
      startsAtBefore,
      status,
      limit: OWNER_BOOKINGS_PAGE_SIZE,
      offset,
    }),
    countOwnerBookings({ startsAtFrom, startsAtBefore, status }),
    summarizeOwnerPaymentsOverview(now),
    listServices({ activeOnly: false }),
    listOwnerWindowAnalyticsRows({ startsAtFrom, startsAtBefore }),
  ]);
  const fallbackCurrency = catalogueServices[0]?.currency?.trim() || "USD";
  const primaryCurrency =
    rawOverview.capturedByCurrency[0]?.currency ?? fallbackCurrency;

  const items: OwnerBookingListItem[] = rows.map((row) => {
    const startWall = utcToLocal(timezone, row.startsAt);
    const endWall = utcToLocal(timezone, row.endsAt);
    const amount = row.paymentAmount ?? row.servicePrice;
    const currency = row.paymentCurrency ?? row.serviceCurrency;

    return {
      id: row.id,
      serviceId: row.serviceId,
      serviceName: row.serviceName,
      durationMinutes: row.durationMinutes,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      localDate: startWall.date,
      localStartTime: startWall.time,
      localEndTime: endWall.time,
      zoneLabel: zoneLabelFor(timezone, startWall.date),
      status: row.status,
      holdExpiresAt: row.holdExpiresAt,
      customerName: row.customerName,
      amountLabel: amountLabelFor(amount, currency),
      paymentProvider: row.paymentProvider,
      paymentStatus: row.paymentStatus,
      refundRequired: row.refundRequired,
      providerRefundId: row.providerRefundId,
    };
  });

  return {
    state: "ready",
    business: {
      name: businessName,
      timezone,
      zoneLabel: zoneLabelFor(timezone, today),
      today,
    },
    filter: {
      from,
      to,
      status: status ?? null,
      page,
      pageSize: OWNER_BOOKINGS_PAGE_SIZE,
    },
    paymentsOverview: projectPaymentsOverview(rawOverview, fallbackCurrency),
    analytics: buildOwnerAnalyticsSummary({
      rows: windowAnalyticsRows,
      timezone,
      from,
      to,
      primaryCurrency,
    }),
    totalCount,
    totalPages: Math.max(1, Math.ceil(totalCount / OWNER_BOOKINGS_PAGE_SIZE)),
    items,
  };
}

function projectReminderRow(
  row: ReminderRow,
  timezone: string,
  bookingEligible: boolean,
): OwnerBookingReminderDetail {
  const status: OwnerBookingReminderStatus =
    row.sentAt !== null ? "sent" : row.failedAt !== null ? "failed" : "pending";

  return {
    id: row.id,
    channel: row.type,
    status,
    scheduledAt: row.scheduledAt,
    localScheduledAt: utcToLocal(timezone, row.scheduledAt),
    sentAt: row.sentAt,
    localSentAt: row.sentAt === null ? null : utcToLocal(timezone, row.sentAt),
    attempts: row.attempts,
    providerMessageId: row.providerMessageId,
    failureCode: row.failureCode,
    canRetry: status === "failed" && bookingEligible,
  };
}

export async function readOwnerBookingDetail(
  rawBookingId: unknown,
  options: OwnerBookingsReadOptions = {},
): Promise<OwnerBookingDetailRead> {
  const parsedId = parseWith(bookingIdSchema, rawBookingId);

  if (!parsedId.ok) {
    return { state: "not_found" };
  }

  const now = options.now ?? new Date();
  const context = await readBusinessContext();

  if (!context.ok) {
    return { state: "not_configured", issues: context.issues };
  }

  await expireStaleHolds(now);

  const [row, reminderRows] = await Promise.all([
    getOwnerBookingDetailRow(parsedId.data),
    listRemindersForBooking(parsedId.data),
  ]);

  if (row === undefined) {
    return { state: "not_found" };
  }

  const { businessName, timezone } = context.settings;
  const today = todayIn(timezone, now);
  const startWall = utcToLocal(timezone, row.startsAt);
  const endWall = utcToLocal(timezone, row.endsAt);
  const hasStarted = row.startsAt.getTime() <= now.getTime();
  const isFutureConfirmed = row.status === "confirmed" && !hasStarted;
  const serviceAmountLabel = amountLabelFor(
    row.servicePrice,
    row.serviceCurrency,
  );
  const payment: OwnerBookingPaymentDetail | null =
    row.paymentId !== null &&
    row.paymentProvider !== null &&
    row.paymentStatus !== null &&
    row.paymentAmount !== null &&
    row.paymentCurrency !== null &&
    row.refundAttempt !== null
      ? {
          id: row.paymentId,
          provider: row.paymentProvider,
          status: row.paymentStatus,
          orderId: row.paymentOrderId,
          paymentReferenceId: row.paymentReferenceId,
          providerRefundId: row.providerRefundId,
          amount: row.paymentAmount,
          currency: row.paymentCurrency,
          amountLabel: amountLabelFor(row.paymentAmount, row.paymentCurrency),
          refundRequired: row.refundRequired,
          refundAttempt: row.refundAttempt,
        }
      : null;

  return {
    state: "ready",
    business: { name: businessName, timezone, today },
    booking: {
      id: row.id,
      serviceId: row.serviceId,
      serviceName: row.serviceName,
      durationMinutes: row.durationMinutes,
      bufferMinutes: row.bufferMinutes,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      localDate: startWall.date,
      localStartTime: startWall.time,
      localEndTime: endWall.time,
      zoneLabel: zoneLabelFor(timezone, startWall.date),
      status: row.status,
      hasStarted,
      holdExpiresAt: row.holdExpiresAt,
      localHoldExpiresAt:
        row.holdExpiresAt === null
          ? null
          : utcToLocal(timezone, row.holdExpiresAt),
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      customerName: row.customerName,
      customerEmail: row.customerEmail,
      customerPhone: row.customerPhone,
      internalNotes: row.internalNotes,
      amountLabel: payment?.amountLabel ?? serviceAmountLabel,
      payment,
      reminders: reminderRows.map((rem) =>
        projectReminderRow(rem, timezone, isFutureConfirmed),
      ),
      canCancel: isFutureConfirmed,
      canReschedule: isFutureConfirmed,
      canDelete: row.status === "expired" && payment === null,
      canRetryRefund:
        payment !== null &&
        payment.status === "captured" &&
        payment.refundRequired &&
        payment.paymentReferenceId !== null &&
        payment.providerRefundId === null,
    },
  };
}

export type CreatedManualBooking = {
  bookingId: string;
  startsAt: Date;
  endsAt: Date;
};

export async function createOwnerManualBooking(
  input: unknown,
  options: { now?: Date } = {},
): Promise<ValidationResult<CreatedManualBooking>> {
  const parsed = parseWith(createManualBookingSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  const now = options.now ?? new Date();
  const context = await readBusinessContext();

  if (!context.ok) {
    return rejected(...context.issues);
  }

  const { timezone, slotIntervalMinutes } = context.settings;
  const customerParsed = customerDetailsSchema(timezone).safeParse({
    customerName: parsed.data.customerName,
    customerEmail: parsed.data.customerEmail,
    customerPhone: parsed.data.customerPhone,
  });

  if (!customerParsed.success) {
    return rejected(...toIssues(customerParsed.error));
  }

  const startResolved = localToUtc(
    timezone,
    parsed.data.date,
    parsed.data.time,
  );

  if (startResolved.status === "missing") {
    return rejected(
      issue(
        "time",
        "local_time_missing",
        "That time does not occur on this date in the business timezone",
      ),
    );
  }

  const startsAt = startResolved.instant;

  if (startsAt.getTime() <= now.getTime()) {
    return rejected(
      issue(
        "time",
        "appointment_in_past",
        "Manual appointments must be scheduled in the future",
      ),
    );
  }

  return getDb().transaction(async (executor) => {
    await expireStaleHolds(now, executor);

    const service = await getService(parsed.data.serviceId, executor);

    if (service === undefined) {
      return rejected(
        issue("serviceId", "not_found", "No service has that identifier"),
      );
    }

    if (!fitsSlotGrid(service.durationMinutes, slotIntervalMinutes)) {
      return rejected(
        issue(
          "serviceId",
          "service_degraded",
          `Service duration (${service.durationMinutes} min) does not fit the ${slotIntervalMinutes}-minute grid`,
        ),
      );
    }

    const endsAt = shiftByMinutes(startsAt, service.durationMinutes);
    const widestBufferMinutes = await readWidestBufferMinutes(executor);
    const lockKeys = holdLockKeys({
      timezone,
      startsAt,
      endsAt,
      widestBufferMinutes,
    });

    if (!lockKeys.ok) {
      return rejected(...lockKeys.issues);
    }

    await takeHoldLocks(lockKeys.data, executor);

    const blocking = await listBlockingBookings(startsAt, endsAt, executor);
    const candidateWidenedEnd = shiftByMinutes(endsAt, service.bufferMinutes);
    const clash = blocking.find((row) => {
      const rowWidenedEnd = shiftByMinutes(row.endsAt, row.bufferMinutes);
      return (
        rangesOverlap(
          startsAt,
          candidateWidenedEnd,
          row.startsAt,
          row.endsAt,
        ) || rangesOverlap(startsAt, endsAt, row.startsAt, rowWidenedEnd)
      );
    });

    if (clash !== undefined) {
      return rejected(
        issue(
          "time",
          "slot_conflict",
          "That appointment window overlaps an existing booking, hold, or cleanup buffer",
        ),
      );
    }

    await beginHoldInsert(executor);

    try {
      const created = await insertConfirmedOwnerBooking(
        {
          serviceId: service.id,
          startsAt,
          endsAt,
          customerName: customerParsed.data.customerName,
          customerEmail: customerParsed.data.customerEmail,
          customerPhone: customerParsed.data.customerPhone,
          internalNotes:
            parsed.data.internalNotes && parsed.data.internalNotes.length > 0
              ? parsed.data.internalNotes
              : null,
        },
        executor,
      );

      await scheduleBookingReminders(
        {
          bookingId: created.id,
          startsAt,
          confirmedAt: now,
        },
        executor,
      );

      return success({
        bookingId: created.id,
        startsAt: created.startsAt,
        endsAt: created.endsAt,
      });
    } catch (error) {
      await undoHoldInsert(executor);

      if (
        error instanceof DbConflictError &&
        error.constraint === "bookings_no_overlap"
      ) {
        return rejected(
          issue(
            "time",
            "slot_conflict",
            "That appointment window overlaps an existing booking or active hold",
          ),
        );
      }

      throw error;
    }
  });
}

export type RescheduledBooking = {
  bookingId: string;
  startsAt: Date;
  endsAt: Date;
};

export async function rescheduleOwnerBooking(
  input: unknown,
  options: { now?: Date } = {},
): Promise<ValidationResult<RescheduledBooking>> {
  const parsed = parseWith(rescheduleBookingSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  const now = options.now ?? new Date();
  const context = await readBusinessContext();

  if (!context.ok) {
    return rejected(...context.issues);
  }

  const { timezone } = context.settings;
  const startResolved = localToUtc(
    timezone,
    parsed.data.date,
    parsed.data.time,
  );

  if (startResolved.status === "missing") {
    return rejected(
      issue(
        "time",
        "local_time_missing",
        "That time does not occur on this date in the business timezone",
      ),
    );
  }

  const startsAt = startResolved.instant;

  if (startsAt.getTime() <= now.getTime()) {
    return rejected(
      issue(
        "time",
        "appointment_in_past",
        "Rescheduled time must be in the future",
      ),
    );
  }

  const { bookingId } = parsed.data;

  return getDb().transaction(async (executor) => {
    await expireStaleHolds(now, executor);

    const locked = await lockBookingStatus(bookingId, executor);

    if (locked === undefined) {
      return rejected(
        issue("bookingId", "not_found", "No booking has that identifier"),
      );
    }

    if (locked.status !== "confirmed") {
      return rejected(
        issue(
          "bookingId",
          "booking_not_reschedulable",
          `Cannot reschedule a ${locked.status} booking; only confirmed appointments can be rescheduled`,
        ),
      );
    }

    if (locked.startsAt.getTime() <= now.getTime()) {
      return rejected(
        issue(
          "bookingId",
          "appointment_already_started",
          "This appointment has already started and cannot be rescheduled",
        ),
      );
    }

    const detail = await getOwnerBookingDetailRow(bookingId, executor);

    if (detail === undefined) {
      return rejected(
        issue("bookingId", "not_found", "No booking has that identifier"),
      );
    }

    const endsAt = shiftByMinutes(startsAt, detail.durationMinutes);
    const widestBufferMinutes = await readWidestBufferMinutes(executor);
    const lockKeys = holdLockKeys({
      timezone,
      startsAt,
      endsAt,
      widestBufferMinutes,
    });

    if (!lockKeys.ok) {
      return rejected(...lockKeys.issues);
    }

    await takeHoldLocks(lockKeys.data, executor);

    const blocking = (
      await listBlockingBookings(startsAt, endsAt, executor)
    ).filter((row) => row.id !== bookingId);
    const candidateWidenedEnd = shiftByMinutes(endsAt, detail.bufferMinutes);
    const clash = blocking.find((row) => {
      const rowWidenedEnd = shiftByMinutes(row.endsAt, row.bufferMinutes);
      return (
        rangesOverlap(
          startsAt,
          candidateWidenedEnd,
          row.startsAt,
          row.endsAt,
        ) || rangesOverlap(startsAt, endsAt, row.startsAt, rowWidenedEnd)
      );
    });

    if (clash !== undefined) {
      return rejected(
        issue(
          "time",
          "slot_conflict",
          "That new time overlaps another booking, hold, or cleanup buffer",
        ),
      );
    }

    await beginBookingCancelAttempt(executor);

    try {
      const updated = await updateConfirmedBookingWindow(
        { bookingId, startsAt, endsAt, now },
        executor,
      );

      if (updated === undefined) {
        return rejected(
          issue(
            "bookingId",
            "booking_not_reschedulable",
            "Booking is no longer confirmed",
          ),
        );
      }

      await deleteUnsentRemindersForBooking(bookingId, executor);
      await scheduleBookingReminders(
        { bookingId, startsAt, confirmedAt: now },
        executor,
      );

      return success({ bookingId, startsAt, endsAt });
    } catch (error) {
      await undoBookingCancelAttempt(executor);

      if (
        error instanceof DbConflictError &&
        error.constraint === "bookings_no_overlap"
      ) {
        return rejected(
          issue(
            "time",
            "slot_conflict",
            "That new time overlaps another booking or hold",
          ),
        );
      }

      throw error;
    }
  });
}

export type UpdatedBookingNotes = {
  bookingId: string;
  internalNotes: string | null;
};

export async function saveOwnerBookingNotes(
  input: unknown,
  options: { now?: Date } = {},
): Promise<ValidationResult<UpdatedBookingNotes>> {
  const parsed = parseWith(updateBookingNotesSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  const now = options.now ?? new Date();
  const normalized =
    parsed.data.internalNotes.length > 0 ? parsed.data.internalNotes : null;
  const updated = await updateBookingInternalNotes(
    parsed.data.bookingId,
    normalized,
    now,
  );

  if (updated === undefined) {
    return rejected(
      issue("bookingId", "not_found", "No booking has that identifier"),
    );
  }

  return success({
    bookingId: updated.id,
    internalNotes: updated.internalNotes,
  });
}

export type DeletedTerminalBooking = {
  deletedId: string;
};

export async function deleteExpiredBooking(
  input: unknown,
  options: { now?: Date } = {},
): Promise<ValidationResult<DeletedTerminalBooking>> {
  const parsed = parseWith(deleteTerminalBookingSchema, input);

  if (!parsed.ok) {
    return parsed;
  }

  const now = options.now ?? new Date();
  await expireStaleHolds(now);

  const removed = await deleteUnpaidExpiredBooking(parsed.data.bookingId);

  if (!removed) {
    return rejected(
      issue(
        "bookingId",
        "booking_not_deletable",
        "Only unpaid expired holds can be deleted; appointments and payment ledger records are retained for audit",
      ),
    );
  }

  return success({ deletedId: parsed.data.bookingId });
}

export async function purgeExpiredUnpaidBookings(
  options: { now?: Date } = {},
): Promise<{ purgedCount: number }> {
  const now = options.now ?? new Date();
  await expireStaleHolds(now);
  const purgedCount = await purgeUnpaidExpiredBookings();
  return { purgedCount };
}

function refundStatusLabelForExport(row: OwnerBookingListRow): string {
  if (row.paymentStatus === "refunded") {
    return "refunded";
  }

  if (row.refundRequired) {
    return row.providerRefundId !== null ? "pending" : "retry_required";
  }

  return "none";
}

function escapeCsvCell(raw: string, neutralizeFormula = false): string {
  const guarded =
    neutralizeFormula && /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;

  if (/[",\r\n]/.test(guarded)) {
    return `"${guarded.replace(/"/g, '""')}"`;
  }

  return guarded;
}

export const OWNER_BOOKINGS_CSV_HEADERS = [
  "booking_id",
  "service",
  "date",
  "start_end_local",
  "status",
  "customer_name",
  "amount",
  "payment_provider",
  "payment_status",
  "refund_status",
] as const;

export type OwnerBookingsExportResult =
  | { state: "not_configured"; issues: ValidationIssue[] }
  | { state: "invalid_query"; issues: ValidationIssue[] }
  | {
      state: "ready";
      filename: string;
      content: string;
      rowCount: number;
    };

export async function exportOwnerBookingsCsv(
  rawQuery: unknown = {},
  options: OwnerBookingsReadOptions = {},
): Promise<OwnerBookingsExportResult> {
  const now = options.now ?? new Date();
  const context = await readBusinessContext();

  if (!context.ok) {
    return { state: "not_configured", issues: context.issues };
  }

  const parsedQuery = readOwnerBookingsQuery(rawQuery);

  if (parsedQuery.status === "invalid") {
    return { state: "invalid_query", issues: parsedQuery.issues };
  }

  await expireStaleHolds(now);

  const { timezone } = context.settings;
  const today = todayIn(timezone, now);
  const { from, to } = resolveDateRange(
    today,
    parsedQuery.query.from,
    parsedQuery.query.to,
  );
  const status = parsedQuery.query.status;
  const startsAtFrom = startOfLocalDay(timezone, from);
  const startsAtBefore = startOfLocalDay(timezone, addDays(to, 1));

  const rows = await listOwnerBookingsForExport({
    startsAtFrom,
    startsAtBefore,
    status,
  });

  const lines: string[] = [OWNER_BOOKINGS_CSV_HEADERS.join(",")];

  for (const row of rows) {
    const startWall = utcToLocal(timezone, row.startsAt);
    const endWall = utcToLocal(timezone, row.endsAt);
    const zoneLabel = zoneLabelFor(timezone, startWall.date);
    const amount = row.paymentAmount ?? row.servicePrice;
    const currency = row.paymentCurrency ?? row.serviceCurrency;

    const cells = [
      escapeCsvCell(row.id),
      escapeCsvCell(row.serviceName, true),
      escapeCsvCell(startWall.date),
      escapeCsvCell(`${startWall.time}-${endWall.time} (${zoneLabel})`),
      escapeCsvCell(row.status),
      escapeCsvCell(row.customerName ?? "", true),
      escapeCsvCell(amountLabelFor(amount, currency)),
      escapeCsvCell(row.paymentProvider ?? ""),
      escapeCsvCell(row.paymentStatus ?? "unpaid"),
      escapeCsvCell(refundStatusLabelForExport(row)),
    ];

    lines.push(cells.join(","));
  }

  const statusSuffix = status ? `-${status}` : "";
  return {
    state: "ready",
    filename: `slotsync-bookings-${from}-to-${to}${statusSuffix}.csv`,
    content: `${lines.join("\r\n")}\r\n`,
    rowCount: rows.length,
  };
}

export async function exportOwnerBookingsIcs(
  rawQuery: unknown = {},
  options: OwnerBookingsReadOptions = {},
): Promise<OwnerBookingsExportResult> {
  const now = options.now ?? new Date();
  const context = await readBusinessContext();

  if (!context.ok) {
    return { state: "not_configured", issues: context.issues };
  }

  const parsedQuery = readOwnerBookingsQuery(rawQuery);

  if (parsedQuery.status === "invalid") {
    return { state: "invalid_query", issues: parsedQuery.issues };
  }

  await expireStaleHolds(now);

  const { businessName, timezone, studioLocationText } = context.settings;
  const today = todayIn(timezone, now);
  const { from, to } = resolveDateRange(
    today,
    parsedQuery.query.from,
    parsedQuery.query.to,
  );
  const status = parsedQuery.query.status;
  const startsAtFrom = startOfLocalDay(timezone, from);
  const startsAtBefore = startOfLocalDay(timezone, addDays(to, 1));

  const rows = await listOwnerBookingsForExport({
    startsAtFrom,
    startsAtBefore,
    status,
  });

  const events: IcsEventInput[] = rows
    .filter((row) => row.status !== "expired")
    .map((row) => {
      const amount = row.paymentAmount ?? row.servicePrice;
      const currency = row.paymentCurrency ?? row.serviceCurrency;
      const customerPart = row.customerName ? ` · ${row.customerName}` : "";

      return {
        uid: `booking-${row.id}@slotsync.local`,
        startsAt: row.startsAt,
        endsAt: row.endsAt,
        summary: `${row.serviceName}${customerPart}`,
        description: `Status: ${row.status}\nAmount: ${amountLabelFor(amount, currency)}\nBooking ID: ${row.id}`,
        location: studioLocationText || undefined,
        status:
          row.status === "confirmed"
            ? "CONFIRMED"
            : row.status === "cancelled"
              ? "CANCELLED"
              : "TENTATIVE",
      };
    });

  return {
    state: "ready",
    filename: `slotsync-schedule-${from}-to-${to}.ics`,
    content: formatIcsCalendar({
      calendarName: `${businessName} · Appointments`,
      timezone,
      generatedAt: now,
      events,
    }),
    rowCount: events.length,
  };
}

export async function exportSingleBookingIcs(
  rawBookingId: unknown,
  options: OwnerBookingsReadOptions = {},
): Promise<
  | { state: "not_found" }
  | { state: "not_configured"; issues: ValidationIssue[] }
  | { state: "ready"; filename: string; content: string }
> {
  const detail = await readOwnerBookingDetail(rawBookingId, options);

  if (detail.state === "not_found") {
    return { state: "not_found" };
  }

  if (detail.state === "not_configured") {
    return { state: "not_configured", issues: detail.issues };
  }

  const now = options.now ?? new Date();
  const { booking, business } = detail;
  const context = await readBusinessContext();
  const locationText = context.ok
    ? context.settings.studioLocationText || undefined
    : undefined;
  const customerPart = booking.customerName ? ` · ${booking.customerName}` : "";

  return {
    state: "ready",
    filename: `slotsync-booking-${booking.id.slice(0, 8)}.ics`,
    content: formatIcsCalendar({
      calendarName: `${business.name} · Appointment`,
      timezone: business.timezone,
      generatedAt: now,
      events: [
        {
          uid: `booking-${booking.id}@slotsync.local`,
          startsAt: booking.startsAt,
          endsAt: booking.endsAt,
          updatedAt: booking.updatedAt,
          summary: `${booking.serviceName}${customerPart}`,
          description: `Service: ${booking.serviceName} (${booking.durationMinutes} min)\nStatus: ${booking.status}\nAmount: ${booking.amountLabel}\nBooking ID: ${booking.id}`,
          location: locationText,
          status:
            booking.status === "confirmed"
              ? "CONFIRMED"
              : booking.status === "cancelled"
                ? "CANCELLED"
                : "TENTATIVE",
        },
      ],
    }),
  };
}
